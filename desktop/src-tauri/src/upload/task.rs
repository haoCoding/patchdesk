//! 上传任务：各服务器、各文件的进度与结果由后端持有。
//!
//! 和发版任务一样：「关窗时释放界面内存」会销毁 WebView，进度只在 React 里就会丢，
//! 所以整份任务放这里，每次变化发 [`EVENT`]，前端重建时用 [`snapshot`] 恢复。
//!
//! 各服务器同时传，同一台服务器上的文件一个接一个传。每个文件先传成 `名字.uploading`，
//! 核对大小后再改名：传到一半断了，服务器上也不会出现一个半截的同名补丁。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use super::remote::{self, Connected, Remote};
use super::store::ServerConfig;
use crate::release::error::AppError;
use crate::release::prepare::file_name;

pub const EVENT: &str = "upload:task";
/// 进度事件最多这么频繁：一个 64KB 块发一次会把前端刷爆。
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Upload,
    /// 服务器上已有同名文件，用户选了覆盖。
    Overwrite,
    /// 服务器上已有同名文件，用户选了跳过。
    Skip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Waiting,
    Uploading,
    Ok,
    Skipped,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub path: String,
    pub file: String,
    pub action: Action,
    pub phase: Phase,
    pub sent: u64,
    pub total: u64,
    pub msg: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProgress {
    pub server_id: String,
    pub name: String,
    /// 这台服务器上的上传目录，如 `/patch/2026/1229`。
    pub dir: String,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadTask {
    pub id: u64,
    pub date_dir: String,
    pub servers: Vec<ServerProgress>,
    pub finished: bool,
    pub cancelled: bool,
}

/// 一台服务器要传的内容：密码已从密钥库取出，每个文件 `(本地路径, 大小, 动作)`。
pub struct Job {
    pub server: ServerConfig,
    pub password: String,
    pub files: Vec<(String, u64, Action)>,
}

static TASK: Mutex<Option<UploadTask>> = Mutex::new(None);
static SEQ: AtomicU64 = AtomicU64::new(0);
static CANCEL: AtomicBool = AtomicBool::new(false);

fn current() -> MutexGuard<'static, Option<UploadTask>> {
    TASK.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn snapshot() -> Option<UploadTask> {
    current().clone()
}

fn busy() -> AppError {
    AppError::input("upload.busy", "上一批还在上传中，等它结束后再操作")
}

pub fn is_running() -> bool {
    current().as_ref().is_some_and(|t| !t.finished)
}

/// 清掉已结束的任务（「再传一批」）。还在传的不能清，不然结果无处可看。
pub fn clear() -> Result<(), AppError> {
    let mut guard = current();
    if guard.as_ref().is_some_and(|t| !t.finished) {
        return Err(busy());
    }
    *guard = None;
    Ok(())
}

/// 取消：正在传的文件中止并删掉临时文件，没开始的不再传，已传完的不动。
pub fn cancel() {
    if is_running() {
        CANCEL.store(true, Ordering::SeqCst);
    }
}

fn update(app: &AppHandle, id: u64, f: impl FnOnce(&mut UploadTask)) -> Option<UploadTask> {
    let task = {
        let mut guard = current();
        let task = guard.as_mut().filter(|t| t.id == id)?;
        f(task);
        task.clone()
    };
    if let Err(e) = app.emit(EVENT, &task) {
        log::warn!("推送上传进度失败：{e}");
    }
    Some(task)
}

fn item(path: &str, total: u64, action: Action) -> Item {
    let skip = action == Action::Skip;
    Item {
        path: path.to_string(),
        file: file_name(path),
        action,
        phase: if skip { Phase::Skipped } else { Phase::Waiting },
        sent: 0,
        total,
        msg: if skip {
            "服务器上已有同名文件，按你的选择跳过".into()
        } else {
            String::new()
        },
    }
}

/// 登记任务并在后台开始传，立即返回初始快照。
pub fn start(app: &AppHandle, date_dir: &str, jobs: Vec<Job>) -> Result<UploadTask, AppError> {
    let task = {
        let mut guard = current();
        if guard.as_ref().is_some_and(|t| !t.finished) {
            return Err(busy());
        }
        CANCEL.store(false, Ordering::SeqCst);
        let task = UploadTask {
            id: SEQ.fetch_add(1, Ordering::SeqCst) + 1,
            date_dir: date_dir.to_string(),
            servers: jobs
                .iter()
                .map(|j| ServerProgress {
                    server_id: j.server.id.clone(),
                    name: j.server.name.clone(),
                    dir: j.server.dir(date_dir),
                    items: j.files.iter().map(|(p, n, a)| item(p, *n, *a)).collect(),
                })
                .collect(),
            finished: false,
            cancelled: false,
        };
        *guard = Some(task.clone());
        task
    };
    let (app, id, date_dir) = (app.clone(), task.id, date_dir.to_string());
    tauri::async_runtime::spawn(async move {
        let runs = jobs.into_iter().enumerate().map(|(k, job)| {
            let (app, date_dir) = (app.clone(), date_dir.clone());
            tauri::async_runtime::spawn_blocking(move || run_server(&app, id, k, &date_dir, job))
        });
        futures_util::future::join_all(runs).await;
        let cancelled = CANCEL.load(Ordering::SeqCst);
        if let Some(task) = update(&app, id, |t| {
            t.finished = true;
            t.cancelled = cancelled;
        }) {
            crate::notify::toast_if_away(&app, &summary(&task.servers));
        }
    });
    Ok(task)
}

/// 一台服务器：连上、建日期目录、逐个传。连不上或建不了目录，这台的文件全部算失败。
fn run_server(app: &AppHandle, id: u64, k: usize, date_dir: &str, job: Job) {
    let set = |j: usize, phase: Phase, msg: String| {
        update(app, id, |t| {
            let it = &mut t.servers[k].items[j];
            it.phase = phase;
            it.msg = msg;
        });
    };
    let pending = |phase: Phase, msg: &str| {
        update(app, id, |t| {
            for it in &mut t.servers[k].items {
                if matches!(it.phase, Phase::Waiting | Phase::Uploading) {
                    it.phase = phase;
                    it.msg = msg.to_string();
                }
            }
        });
    };
    let s = &job.server;
    let mut r = match open(s, &job.password, date_dir) {
        Ok(r) => r,
        Err(e) => return pending(Phase::Failed, &e.detail),
    };
    let dir = s.dir(date_dir);
    for (j, (path, total, action)) in job.files.iter().enumerate() {
        if *action == Action::Skip {
            continue;
        }
        if CANCEL.load(Ordering::SeqCst) {
            return pending(Phase::Cancelled, "已取消，没有上传");
        }
        set(j, Phase::Uploading, String::new());
        let mut last = Instant::now();
        let mut progress = |sent: u64| {
            if last.elapsed() >= PROGRESS_EVERY {
                last = Instant::now();
                update(app, id, |t| t.servers[k].items[j].sent = sent);
            }
            !CANCEL.load(Ordering::SeqCst)
        };
        let target = format!("{dir}/{}", file_name(path));
        match upload_one(&mut *r, path, *total, &target, *action, &mut progress) {
            Ok(true) => {
                update(app, id, |t| {
                    let it = &mut t.servers[k].items[j];
                    (it.phase, it.sent, it.msg) = (Phase::Ok, *total, format!("已上传到 {target}"));
                });
            }
            Ok(false) => set(
                j,
                Phase::Skipped,
                "上传期间服务器上出现了同名文件，没有覆盖".into(),
            ),
            Err(e) if e.code == "upload.cancelled" => {
                set(j, Phase::Cancelled, "已取消，临时文件已删除".into());
            }
            Err(e) => set(j, Phase::Failed, e.detail),
        }
    }
}

fn open(s: &ServerConfig, password: &str, date_dir: &str) -> Result<Box<dyn Remote>, AppError> {
    let mut r = match remote::connect(s, password)? {
        Connected::Ready(r) => r,
        Connected::Untrusted(_) => return Err(untrusted(s)),
    };
    remote::ensure_dir(&mut *r, &s.root, date_dir)?;
    Ok(r)
}

pub fn untrusted(s: &ServerConfig) -> AppError {
    let what = if s.fingerprint.is_some() {
        "服务器指纹和上次确认的不一样（服务器重装过，或连到了冒充的服务器）"
    } else {
        "服务器指纹还没有确认"
    };
    AppError::input("upload.untrusted", format!("「{}」{what}", s.name))
        .with_hint("到设置 · 正式环境里编辑它，点「测试连接」核对指纹后信任")
}

/// 传一个文件。返回 `false` = 传完后发现服务器上已有同名文件且没选覆盖，已丢弃本次上传。
fn upload_one(
    r: &mut dyn Remote,
    path: &str,
    total: u64,
    target: &str,
    action: Action,
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<bool, AppError> {
    let temp = format!("{target}.uploading");
    let mut file =
        std::fs::File::open(path).map_err(|e| AppError::io(&format!("读取补丁包 {path}"), e))?;
    if let Err(e) = r.put(&temp, &mut file, progress) {
        let _ = r.remove(&temp);
        return Err(e);
    }
    match r.stat(&temp)? {
        Some(st) if st.size == total => {}
        other => {
            let _ = r.remove(&temp);
            let got = other.map_or("没找到".to_string(), |st| format!("{} 字节", st.size));
            return Err(AppError::data(
                "upload.sizeMismatch",
                format!("传完后核对大小不一致：本地 {total} 字节，服务器上 {got}，已丢弃"),
            ));
        }
    }
    if r.stat(target)?.is_some() {
        if action != Action::Overwrite {
            r.remove(&temp)?;
            return Ok(false);
        }
        // 新文件已完整传到临时名下才删旧的：SFTP 和不少 FTP 服务器不允许改名盖掉已有文件。
        r.remove(target)?;
    }
    r.rename(&temp, target).map_err(|e| {
        AppError::data(
            "upload.rename",
            format!("{}；新文件在 {temp}，请到服务器上手工改名", e.detail),
        )
    })?;
    Ok(true)
}

/// 桌面通知文案：每台服务器一句。
pub fn summary(servers: &[ServerProgress]) -> String {
    let parts: Vec<String> = servers
        .iter()
        .map(|s| {
            let count = |p: Phase| s.items.iter().filter(|i| i.phase == p).count();
            let counts = [
                (Phase::Ok, "成功"),
                (Phase::Skipped, "跳过"),
                (Phase::Failed, "失败"),
                (Phase::Cancelled, "取消"),
            ]
            .iter()
            .filter(|(p, _)| count(*p) > 0)
            .map(|(p, label)| format!("{} 个{label}", count(*p)))
            .collect::<Vec<_>>();
            format!("{} {}", s.name, counts.join("、"))
        })
        .collect();
    format!("正式上传结束。{}", parts.join("；"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::upload::remote::Stat;
    use std::collections::HashMap;
    use std::io::Read;

    /// 内存里的服务器：只记文件内容，`fail_rename` 模拟改名被拒。
    #[derive(Default)]
    struct Mem {
        files: HashMap<String, Vec<u8>>,
        fail_put_after: Option<usize>,
    }

    impl Remote for Mem {
        fn dir_exists(&mut self, _: &str) -> Result<bool, AppError> {
            Ok(true)
        }
        fn make_dir(&mut self, _: &str) -> Result<(), AppError> {
            Ok(())
        }
        fn stat(&mut self, path: &str) -> Result<Option<Stat>, AppError> {
            Ok(self.files.get(path).map(|d| Stat {
                size: d.len() as u64,
                modified: None,
            }))
        }
        fn put(
            &mut self,
            path: &str,
            src: &mut dyn Read,
            progress: &mut dyn FnMut(u64) -> bool,
        ) -> Result<(), AppError> {
            let mut data = Vec::new();
            src.read_to_end(&mut data).unwrap();
            if let Some(n) = self.fail_put_after {
                self.files.insert(path.into(), data[..n].to_vec());
                return Err(AppError::unavailable("x", "连接中断"));
            }
            if !progress(data.len() as u64) {
                self.files.insert(path.into(), data);
                return Err(remote::cancelled());
            }
            self.files.insert(path.into(), data);
            Ok(())
        }
        fn rename(&mut self, from: &str, to: &str) -> Result<(), AppError> {
            let data = self.files.remove(from).unwrap();
            assert!(!self.files.contains_key(to), "改名不能盖掉已有文件");
            self.files.insert(to.into(), data);
            Ok(())
        }
        fn remove(&mut self, path: &str) -> Result<(), AppError> {
            self.files.remove(path);
            Ok(())
        }
        fn encoding_label(&self) -> &'static str {
            "UTF-8"
        }
    }

    fn zip(content: &[u8]) -> (std::path::PathBuf, String) {
        let dir = std::env::temp_dir().join(format!(
            "patchdesk-up-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("7691_采购.zip");
        std::fs::write(&path, content).unwrap();
        (dir, path.to_string_lossy().into_owned())
    }

    const T: &str = "/patch/2026/1229/7691_采购.zip";

    #[test]
    fn 先传临时名再改名_不留临时文件() {
        let (dir, path) = zip(b"PK-new");
        let mut mem = Mem::default();
        assert!(upload_one(&mut mem, &path, 6, T, Action::Upload, &mut |_| true).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(mem.files.len(), 1);
        assert_eq!(mem.files[T], b"PK-new");
    }

    #[test]
    fn 同名文件_选覆盖才替换_没选就丢弃本次上传() {
        let (dir, path) = zip(b"PK-new");
        let mut mem = Mem::default();
        mem.files.insert(T.into(), b"PK-old".to_vec());
        assert!(!upload_one(&mut mem, &path, 6, T, Action::Upload, &mut |_| true).unwrap());
        assert_eq!(mem.files.len(), 1, "临时文件已删");
        assert_eq!(mem.files[T], b"PK-old");
        assert!(upload_one(&mut mem, &path, 6, T, Action::Overwrite, &mut |_| true).unwrap());
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(mem.files.len(), 1);
        assert_eq!(mem.files[T], b"PK-new");
    }

    #[test]
    fn 断线或取消_删掉临时文件_旧文件不动() {
        let (dir, path) = zip(b"PK-new");
        let mut mem = Mem {
            fail_put_after: Some(3),
            ..Mem::default()
        };
        mem.files.insert(T.into(), b"PK-old".to_vec());
        let e = upload_one(&mut mem, &path, 6, T, Action::Overwrite, &mut |_| true).unwrap_err();
        assert_eq!(e.detail, "连接中断");
        assert_eq!(mem.files.len(), 1);
        assert_eq!(mem.files[T], b"PK-old", "新文件没传完时不能删旧的");
        mem.fail_put_after = None;
        let e = upload_one(&mut mem, &path, 6, T, Action::Overwrite, &mut |_| false).unwrap_err();
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(e.code, "upload.cancelled");
        assert_eq!(mem.files.len(), 1);
        assert_eq!(mem.files[T], b"PK-old");
    }

    #[test]
    fn 大小对不上就丢弃() {
        let (dir, path) = zip(b"PK-new");
        let mut mem = Mem::default();
        let e = upload_one(&mut mem, &path, 99, T, Action::Upload, &mut |_| true).unwrap_err();
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(e.code, "upload.sizeMismatch");
        assert!(mem.files.is_empty());
    }

    #[test]
    fn 通知文案每台服务器一句_只列有的结果() {
        let mk = |phase| Item {
            phase,
            ..item("D:/a.zip", 1, Action::Upload)
        };
        let server = |name: &str, items| ServerProgress {
            server_id: name.into(),
            name: name.into(),
            dir: String::new(),
            items,
        };
        assert_eq!(
            summary(&[
                server("正式A", vec![mk(Phase::Ok), mk(Phase::Ok)]),
                server("正式B", vec![mk(Phase::Failed), mk(Phase::Skipped)]),
            ]),
            "正式上传结束。正式A 2 个成功；正式B 1 个跳过、1 个失败"
        );
    }
}
