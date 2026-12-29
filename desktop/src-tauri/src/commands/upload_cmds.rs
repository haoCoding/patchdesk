//! 正式上传命令层：只做取配置、调 `upload` 模块、改配置。连接与任务都在 `crate::upload`。
//! 密码明文只在单次命令的内存里，不回给前端。

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::release::error::AppError;
use crate::release::prepare::file_name;
use crate::release::secret;
use crate::state::AppState;
use crate::upload::remote::{self, Connected};
use crate::upload::store::{self, ServerConfig, ServerInput, UploadConfig};
use crate::upload::task::{self, Action, Job, UploadTask};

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

/// 正式环境列表。配置里本来就没有密码，可以原样给前端。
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
    edit(&state, |cfg| {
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
    .await
}

#[tauri::command]
pub async fn upload_server_delete(state: State<'_>, id: String) -> Result<UploadConfig, AppError> {
    let cfg = edit(&state, |cfg| {
        cfg.servers.retain(|s| s.id != id);
        Ok(())
    })
    .await?;
    secret::forget(&id);
    Ok(cfg)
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

/// 测试连接：用表单里的值（可以还没保存）登录，并查上传根目录在不在。
/// 不往服务器写探测文件：这是正式环境。密码没填时用已保存的那份。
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
            let root = if server.root.is_empty() {
                "/"
            } else {
                &server.root
            };
            if !r.dir_exists(root)? {
                return Err(AppError::input(
                    "upload.root",
                    format!("已登录，但上传根目录 {root} 不存在"),
                ));
            }
            Ok(TestResult::Ok {
                text: format!(
                    "连接正常：已登录，{root} 存在（文件名编码 {}）",
                    r.encoding_label()
                ),
            })
        }
    })
    .await
}

/// 补丁包大小，给文件列表显示。
#[tauri::command]
pub fn upload_file_sizes(paths: Vec<String>) -> Result<Vec<u64>, AppError> {
    paths.iter().map(|p| zip_size(p)).collect()
}

fn zip_size(path: &str) -> Result<u64, AppError> {
    if !path.to_ascii_lowercase().ends_with(".zip") {
        return Err(AppError::input(
            "upload.notZip",
            format!("只能上传 zip 补丁包：{path}"),
        ));
    }
    std::fs::metadata(path)
        .map(|m| m.len())
        .map_err(|e| AppError::io(&format!("读取补丁包 {path}"), e))
}

/// 取出要用的服务器与密码，按设置里的顺序。任何一台不在或没密码就一台都不连。
async fn targets(
    state: &AppState,
    ids: &[String],
) -> Result<Vec<(ServerConfig, String)>, AppError> {
    if ids.is_empty() {
        return Err(AppError::input(
            "upload.noServer",
            "请勾选要上传到的正式环境",
        ));
    }
    let cfg = state.upload.read().await;
    if let Some(id) = ids.iter().find(|id| store::find(&cfg, id).is_err()) {
        return Err(store::find(&cfg, id).unwrap_err());
    }
    cfg.servers
        .iter()
        .filter(|s| ids.contains(&s.id))
        .map(|s| Ok((s.clone(), secret::load_password(&s.id, &s.name)?)))
        .collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub server_id: String,
    pub server: String,
    pub file: String,
    pub size: u64,
    pub modified: Option<i64>,
}

/// 上传前查同名文件：所有「服务器 × 文件」一次查完，前端只弹一次窗。
/// 日期目录还没有等于没有同名；任何一台查不了就报错，不能当成「没有同名」接着传。
#[tauri::command]
pub async fn upload_check(
    state: State<'_>,
    date_dir: String,
    server_ids: Vec<String>,
    paths: Vec<String>,
) -> Result<Vec<Conflict>, AppError> {
    store::check_date_dir(&date_dir)?;
    let checks = targets(&state, &server_ids)
        .await?
        .into_iter()
        .map(|(s, password)| {
            let (date_dir, paths) = (date_dir.clone(), paths.clone());
            blocking(move || conflicts(&s, &password, &date_dir, &paths))
        });
    let mut out = Vec::new();
    for found in futures_util::future::join_all(checks).await {
        out.extend(found?);
    }
    Ok(out)
}

fn conflicts(
    s: &ServerConfig,
    password: &str,
    date_dir: &str,
    paths: &[String],
) -> Result<Vec<Conflict>, AppError> {
    let mut r = match remote::connect(s, password)? {
        Connected::Ready(r) => r,
        Connected::Untrusted(_) => return Err(task::untrusted(s)),
    };
    let dir = s.dir(date_dir);
    let mut out = Vec::new();
    for path in paths {
        let file = file_name(path);
        let found = r.stat(&format!("{dir}/{file}")).map_err(|e| AppError {
            detail: format!("「{}」{}", s.name, e.detail),
            ..e
        })?;
        if let Some(st) = found {
            out.push(Conflict {
                server_id: s.id.clone(),
                server: s.name.clone(),
                file,
                size: st.size,
                modified: st.modified,
            });
        }
    }
    Ok(out)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartItem {
    pub server_id: String,
    pub path: String,
    pub action: Action,
}

/// 开始上传：服务器、密码、补丁包全部校验通过才开始，开始后立即返回，进度走 `upload:task` 事件。
/// 「重传失败的」也走这里，只传失败项。
#[tauri::command]
pub async fn upload_start(
    app: tauri::AppHandle,
    state: State<'_>,
    date_dir: String,
    items: Vec<StartItem>,
) -> Result<UploadTask, AppError> {
    store::check_date_dir(&date_dir)?;
    if items.is_empty() {
        return Err(AppError::input("upload.noFiles", "至少要有一个补丁包"));
    }
    let ids: Vec<String> = items.iter().map(|i| i.server_id.clone()).collect();
    let mut jobs = Vec::new();
    for (server, password) in targets(&state, &ids).await? {
        let files = items
            .iter()
            .filter(|i| i.server_id == server.id)
            .map(|i| Ok((i.path.clone(), zip_size(&i.path)?, i.action)))
            .collect::<Result<Vec<_>, AppError>>()?;
        jobs.push(Job {
            server,
            password,
            files,
        });
    }
    task::start(&app, &date_dir, jobs)
}

/// 当前（或最近一次已结束的）上传任务。
#[tauri::command]
pub fn upload_task() -> Option<UploadTask> {
    task::snapshot()
}

#[tauri::command]
pub fn upload_task_clear() -> Result<(), AppError> {
    task::clear()
}

#[tauri::command]
pub fn upload_cancel() {
    task::cancel();
}
