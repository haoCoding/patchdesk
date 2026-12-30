//! FTP 命令层：只做取配置、调 `upload` 模块、改配置。连接、传输和本地文件操作都在 `crate::upload`。
//! 密码明文只在单次命令的内存里，不回给前端。前端只传「目录 + 名字」，路径在后端拼。

use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri_plugin_dialog::DialogExt;

use crate::release::error::AppError;
use crate::release::secret;
use crate::state::AppState;
use crate::upload::local::{self, Listing};
use crate::upload::paths::{check_name, check_suffix, join, normalize_dir, parent};
use crate::upload::remote::{self, Connected, Remote};
use crate::upload::session;
use crate::upload::store::{self, ConflictPolicy, ServerConfig, ServerInput, UploadConfig};
use crate::upload::transfer::{self, Conflict, Direction, Job, Pick, Rule, Transfer};

type State<'a> = tauri::State<'a, Arc<AppState>>;

/// 改配置：在写锁里改一份副本，落盘成功才替换内存，写盘失败时内存不变。
async fn edit(
    state: &AppState,
    f: impl FnOnce(&mut UploadConfig) -> Result<(), AppError>,
) -> Result<UploadConfig, AppError> {
    let mut current = state.upload.write().await;
    let mut next = current.clone();
    f(&mut next)?;
    store::save(&state.config_dir, &next)?;
    *current = next.clone();
    Ok(next)
}

/// 连接与文件操作都是阻塞的，放到阻塞线程里跑。
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::internal("upload.task", format!("后台任务异常退出：{e}")))?
}

async fn server(state: &AppState, id: &str) -> Result<ServerConfig, AppError> {
    store::find(&*state.upload.read().await, id).cloned()
}

/// 用浏览连接做一件事。密码只在需要重连时才从密钥库取。
async fn on_server<T: Send + 'static>(
    state: &AppState,
    id: &str,
    f: impl FnOnce(&mut dyn Remote) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let s = server(state, id).await?;
    blocking(move || session::with(&s, || secret::load_password(&s.id, &s.name), f)).await
}

/// FTP 环境列表和同名文件处理方式。配置里本来就没有密码，可以原样给前端。
#[tauri::command]
pub async fn upload_servers(state: State<'_>) -> Result<UploadConfig, AppError> {
    Ok(state.upload.read().await.clone())
}

/// 新增或编辑。先存密码再存配置：密码存不进去就报错，不能让用户以为存上了。
#[tauri::command]
pub async fn upload_server_save(
    state: State<'_>,
    input: ServerInput,
) -> Result<UploadConfig, AppError> {
    let cfg = edit(&state, |cfg| {
        let mut next = store::normalize(&input, &cfg.servers)?;
        next.id = input.id.clone().unwrap_or_else(store::new_id);
        if let Some(p) = input.typed_password() {
            secret::save(&next.id, p)?;
        }
        next.has_password = input.typed_password().is_some();
        match input.id.as_deref() {
            Some(id) => {
                let old = cfg
                    .servers
                    .iter_mut()
                    .find(|s| s.id == id)
                    .ok_or_else(store::gone)?;
                next.has_password |= old.has_password;
                if !store::same_endpoint(old, &next) && next.fingerprint == old.fingerprint {
                    next.fingerprint = None;
                }
                *old = next;
            }
            None => cfg.servers.push(next),
        }
        Ok(())
    })
    .await?;
    if let Some(id) = &input.id {
        session::forget(id);
    }
    Ok(cfg)
}

#[tauri::command]
pub async fn upload_server_delete(state: State<'_>, id: String) -> Result<UploadConfig, AppError> {
    let cfg = edit(&state, |cfg| {
        cfg.servers.retain(|s| s.id != id);
        Ok(())
    })
    .await?;
    secret::forget(&id);
    session::forget(&id);
    Ok(cfg)
}

#[tauri::command]
pub async fn ftp_policy_set(
    state: State<'_>,
    policy: ConflictPolicy,
) -> Result<UploadConfig, AppError> {
    edit(&state, |cfg| {
        cfg.conflict = policy;
        Ok(())
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum TestResult {
    Ok {
        text: String,
    },
    /// 服务器指纹没确认过（`changed` = 和表单里已信任的不一样），等用户核对。
    Untrusted {
        fingerprint: String,
        changed: bool,
    },
}

/// 测试连接：用表单里的值（可以还没保存）登录，并查默认目录在不在。
/// 不往服务器写探测文件。密码没填时用已保存的那份。
#[tauri::command]
pub async fn upload_server_test(
    state: State<'_>,
    input: ServerInput,
) -> Result<TestResult, AppError> {
    let others = state.upload.read().await.servers.clone();
    let server = store::normalize(&input, &others)?;
    let password = match (input.typed_password(), input.id.as_deref()) {
        (Some(p), _) => p.to_string(),
        (None, Some(id)) => secret::load_password(id, &server.name)?,
        (None, None) => return Err(AppError::input("upload.noPassword", "请填写密码")),
    };
    blocking(move || match remote::connect(&server, &password)? {
        Connected::Untrusted(fingerprint) => Ok(TestResult::Untrusted {
            fingerprint,
            changed: server.fingerprint.is_some(),
        }),
        Connected::Ready(mut r) => {
            let home = server.home();
            if !r.dir_exists(home)? {
                return Err(AppError::input(
                    "upload.root",
                    format!("已登录，但默认目录 {home} 不存在"),
                ));
            }
            Ok(TestResult::Ok {
                text: format!(
                    "连接正常：已登录，{home} 存在（文件名编码 {}）",
                    r.encoding_label()
                ),
            })
        }
    })
    .await
}

// ─── 本地栏 ───

#[tauri::command]
pub fn ftp_local_home() -> String {
    local::home()
}

#[tauri::command]
pub async fn ftp_local_list(path: String) -> Result<Listing, AppError> {
    blocking(move || local::list(&path)).await
}

#[tauri::command]
pub async fn ftp_local_rename(dir: String, from: String, to: String) -> Result<(), AppError> {
    blocking(move || local::rename(&dir, &from, &to)).await
}

#[tauri::command]
pub async fn ftp_local_mkdir(dir: String, name: String) -> Result<String, AppError> {
    blocking(move || local::mkdir(&dir, &name)).await
}

/// 在资源管理器里打开：目录直接打开，文件打开所在目录并选中它。
/// 文件不用 open_path：那是 ShellExecute，遇到 exe / bat 会直接运行。
#[tauri::command]
pub async fn ftp_local_open(
    app: tauri::AppHandle,
    dir: String,
    name: Option<String>,
) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let (path, is_dir) = blocking(move || local::open_target(&dir, name.as_deref())).await?;
    let opened = if is_dir {
        app.opener().open_path(path.to_string_lossy(), None::<&str>)
    } else {
        app.opener().reveal_item_in_dir(&path)
    };
    opened.map_err(|e| AppError::env("upload.open", format!("打开 {} 失败：{e}", path.display())))
}

#[tauri::command]
pub async fn ftp_local_ensure_dir(base: String, parts: Vec<String>) -> Result<String, AppError> {
    blocking(move || local::ensure_dir(&base, &parts)).await
}

#[tauri::command]
pub async fn ftp_local_trash(dir: String, names: Vec<String>) -> Result<(), AppError> {
    blocking(move || local::trash(&dir, &names)).await
}

// ─── 远程栏 ───

#[tauri::command]
pub async fn ftp_list(
    state: State<'_>,
    server_id: String,
    path: String,
) -> Result<Listing, AppError> {
    let path = normalize_dir(&path)?;
    on_server(&state, &server_id, move |r| {
        Ok(Listing {
            entries: r.list(&path)?,
            parent: parent(&path),
            path,
        })
    })
    .await
}

/// 逐级建目录，已有的跳过：一键上传到「默认目录/年/月日」前先建好，查同名和右栏跳过去都用得上。
#[tauri::command]
pub async fn ftp_ensure_dir(
    state: State<'_>,
    server_id: String,
    dir: String,
) -> Result<(), AppError> {
    let dir = normalize_dir(&dir)?;
    on_server(&state, &server_id, move |r| remote::ensure_dir(r, &dir)).await
}

#[tauri::command]
pub async fn ftp_pick_files(app: tauri::AppHandle) -> Result<Vec<String>, AppError> {
    super::release_cmds::pick_files(&app, "选择要上传的文件", None).await
}

/// 系统对话框选本地默认目录；取消返回 None。
#[tauri::command]
pub async fn ftp_pick_folder(app: tauri::AppHandle) -> Result<Option<String>, AppError> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("选择本地默认目录")
        .pick_folder(move |dir| {
            let _ = tx.send(dir);
        });
    let dir = rx
        .await
        .map_err(|_| AppError::internal("release.dialog", "文件对话框异常关闭"))?;
    Ok(dir
        .and_then(|d| d.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

fn exists_error(name: &str) -> AppError {
    AppError::input("upload.exists", format!("「{name}」已经存在"))
}

/// 新建和改名前先查同名：不少 FTP 服务器改名时会直接盖掉已有文件。
fn taken(r: &mut dyn Remote, dir: &str, name: &str) -> Result<bool, AppError> {
    Ok(r.list(dir)?.iter().any(|e| e.name == name))
}

#[tauri::command]
pub async fn ftp_mkdir(
    state: State<'_>,
    server_id: String,
    dir: String,
    name: String,
) -> Result<(), AppError> {
    check_name(&name)?;
    let dir = normalize_dir(&dir)?;
    on_server(&state, &server_id, move |r| {
        if taken(r, &dir, &name)? {
            return Err(exists_error(&name));
        }
        r.make_dir(&join(&dir, &name))
    })
    .await
}

#[tauri::command]
pub async fn ftp_rename(
    state: State<'_>,
    server_id: String,
    dir: String,
    from: String,
    to: String,
) -> Result<(), AppError> {
    check_name(&from)?;
    check_name(&to)?;
    let dir = normalize_dir(&dir)?;
    on_server(&state, &server_id, move |r| {
        if taken(r, &dir, &to)? {
            return Err(exists_error(&to));
        }
        r.rename(&join(&dir, &from), &join(&dir, &to))
    })
    .await
}

/// 删除前统计要删多少个文件（文件夹算里面的全部文件），写在确认框里。
#[tauri::command]
pub async fn ftp_count(
    state: State<'_>,
    server_id: String,
    dir: String,
    picks: Vec<Pick>,
) -> Result<usize, AppError> {
    let dir = normalize_dir(&dir)?;
    picks.iter().try_for_each(|p| check_name(&p.name))?;
    on_server(&state, &server_id, move |r| {
        picks.iter().try_fold(0, |n, p| {
            Ok(n + if p.is_dir {
                remote::walk(r, &join(&dir, &p.name))?.files.len()
            } else {
                1
            })
        })
    })
    .await
}

#[tauri::command]
pub async fn ftp_delete(
    state: State<'_>,
    server_id: String,
    dir: String,
    picks: Vec<Pick>,
) -> Result<(), AppError> {
    let dir = normalize_dir(&dir)?;
    picks.iter().try_for_each(|p| check_name(&p.name))?;
    on_server(&state, &server_id, move |r| {
        for p in &picks {
            let path = join(&dir, &p.name);
            if p.is_dir {
                remote::remove_tree(r, &path)?;
            } else {
                r.remove(&path)?;
            }
        }
        Ok(())
    })
    .await
}

// ─── 传输 ───

/// 一次传输：上传时从本地目录到远程目录，下载反过来。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRequest {
    pub server_id: String,
    pub direction: Direction,
    pub from_dir: String,
    pub picks: Vec<Pick>,
    pub to_dir: String,
    /// 上传文件名后缀，前端按环境的模板和本机时间渲染好；查同名和入队传同一个值。
    #[serde(default)]
    pub suffix: String,
}

impl TransferRequest {
    /// 校验名字，并把远程那一侧的目录规整好。
    fn checked(mut self) -> Result<Self, AppError> {
        self.picks.iter().try_for_each(|p| check_name(&p.name))?;
        match self.direction {
            Direction::Up => {
                check_suffix(&self.suffix)?;
                self.to_dir = normalize_dir(&self.to_dir)?;
                // 本地项按磁盘上的实际类型：从资源管理器拖进来的路径不带这个信息
                for p in &mut self.picks {
                    p.is_dir = Path::new(&self.from_dir).join(&p.name).is_dir();
                }
            }
            Direction::Down => {
                self.from_dir = normalize_dir(&self.from_dir)?;
                self.suffix.clear();
            }
        }
        Ok(self)
    }
}

/// 查同名：设置为「询问」时前端先调这个，有同名就弹窗。
#[tauri::command]
pub async fn ftp_conflicts(
    state: State<'_>,
    req: TransferRequest,
) -> Result<Vec<Conflict>, AppError> {
    let req = req.checked()?;
    let id = req.server_id.clone();
    on_server(&state, &id, move |r| {
        transfer::conflicts(
            r,
            req.direction,
            &req.from_dir,
            &req.picks,
            &req.to_dir,
            &req.suffix,
        )
    })
    .await
}

/// 加入传输队列，立即返回；进度走 `ftp:transfers` 事件。
/// `overwrite` 是同名弹窗里选了覆盖的项（只在设置为「询问」时有用）。
#[tauri::command]
pub async fn ftp_enqueue(
    app: tauri::AppHandle,
    state: State<'_>,
    req: TransferRequest,
    overwrite: Vec<String>,
) -> Result<Vec<Transfer>, AppError> {
    let req = req.checked()?;
    if req.picks.is_empty() {
        return Err(AppError::input("upload.noFiles", "请先选中要传的文件"));
    }
    let s = server(&state, &req.server_id).await?;
    let password = secret::load_password(&s.id, &s.name)?;
    let rule = Rule {
        policy: state.upload.read().await.conflict,
        overwrite: overwrite.into_iter().collect::<HashSet<_>>(),
    };
    let jobs = req
        .picks
        .into_iter()
        .map(|pick| Job {
            server: s.clone(),
            password: password.clone(),
            direction: req.direction,
            from_dir: req.from_dir.clone(),
            pick,
            to_dir: req.to_dir.clone(),
            rule: rule.clone(),
            suffix: req.suffix.clone(),
        })
        .collect();
    Ok(transfer::enqueue(Arc::new(app), jobs))
}

#[tauri::command]
pub fn ftp_transfers() -> Vec<Transfer> {
    transfer::snapshot()
}

#[tauri::command]
pub fn ftp_cancel(app: tauri::AppHandle) {
    transfer::cancel(&app);
}

#[tauri::command]
pub fn ftp_clear(app: tauri::AppHandle) {
    transfer::clear(&app);
}
