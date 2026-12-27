//! 提交任务：各环境的进度与结果由后端持有。
//!
//! 一次提交最长要等 30 分钟（测试环境同步部署完才返回），而「关窗时释放界面内存」会销毁整个
//! WebView。结果如果只在 React state 里，重开窗口就不知道哪些环境已经建单，用户会重复提交。
//! 所以这里保存整份任务（含补丁行），每次变化发 [`EVENT`]，前端重建时用 [`snapshot`] 恢复。
//! 同一时刻只有一批在发；已结束的任务保留到下一次提交或用户清掉为止。

use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use super::client::{self, Endpoint, Reply, ZipRow};
use super::error::AppError;
use super::prepare::RowInput;
use super::store::EnvConfig;
use super::{secret, wait};

pub const EVENT: &str = "release:task";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Waiting,
    Sending,
    Ok,
    Failed,
}

/// 一个环境的结果。提交任务与重启命令共用。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvProgress {
    pub env_id: String,
    pub name: String,
    pub phase: Phase,
    /// 成功时是服务端的回复，失败时是错误详情。
    pub msg: String,
    /// 失败但请求可能已到服务端：除了连不上都算，单据可能已建好。
    pub uncertain: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: u64,
    pub memo: String,
    pub restart: bool,
    pub serial: bool,
    pub rows: Vec<RowInput>,
    pub envs: Vec<EnvProgress>,
    pub finished: bool,
}

/// 要发往的一个环境：密钥已从密钥库取出。
pub struct Target {
    pub id: String,
    pub name: String,
    pub ep: Endpoint,
}

impl Target {
    pub fn of(env: &EnvConfig) -> Result<Self, AppError> {
        Ok(Target {
            id: env.id.clone(),
            name: env.name.clone(),
            ep: Endpoint {
                url: env.url.clone(),
                user: env.user.clone(),
                secret: secret::load(&env.id, &env.name)?,
            },
        })
    }
}

static TASK: Mutex<Option<Task>> = Mutex::new(None);
static SEQ: AtomicU64 = AtomicU64::new(0);

fn current() -> MutexGuard<'static, Option<Task>> {
    TASK.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn snapshot() -> Option<Task> {
    current().clone()
}

/// 清掉已结束的任务（「再发一批」）。还在发的不能清，不然结果无处可看。
pub fn clear() -> Result<(), AppError> {
    let mut guard = current();
    if guard.as_ref().is_some_and(|t| !t.finished) {
        return Err(busy());
    }
    *guard = None;
    Ok(())
}

fn busy() -> AppError {
    AppError::input("release.busy", "上一批还在发送中，等它结束后再操作")
}

fn waiting(t: &Target) -> EnvProgress {
    EnvProgress {
        env_id: t.id.clone(),
        name: t.name.clone(),
        phase: Phase::Waiting,
        msg: String::new(),
        uncertain: false,
    }
}

/// 收一个环境的回复：成功且发出了重启，就把它加进重启等待。
pub fn settle(app: &AppHandle, t: &Target, reply: Result<Reply, AppError>) -> EnvProgress {
    let (phase, msg, uncertain) = match reply {
        Ok(reply) => {
            if let Some(w) = client::wait_target(&t.name, &t.ep.url, &reply) {
                wait::add(app, w);
            }
            (Phase::Ok, reply.msg, false)
        }
        // 只有连不上能确定没建单。`flag` 不是 Y 也不行：服务端可能在建单之后的审批、部署环节才失败。
        Err(e) => (Phase::Failed, e.detail, e.code != "release.unreachable"),
    };
    EnvProgress {
        phase,
        msg,
        uncertain,
        ..waiting(t)
    }
}

/// 等完所有环境：`serial` 时上一个回复了才发下一个，否则同时发。
/// 收 `Vec` 而不是迭代器：带闭包的 `Map` 跨 await 持有时，编译器证不出 future 是 `Send`（高阶生命周期的已知限制）。
pub async fn run_all<F: Future>(sends: Vec<F>, serial: bool) -> Vec<F::Output> {
    if !serial {
        return futures_util::future::join_all(sends).await;
    }
    let mut out = Vec::new();
    for send in sends {
        out.push(send.await);
    }
    out
}

/// 改一下当前任务并推给前端。任务已被新的一批替换时什么都不做。
fn update(app: &AppHandle, id: u64, f: impl FnOnce(&mut Task)) -> Option<Task> {
    let task = {
        let mut guard = current();
        let task = guard.as_mut().filter(|t| t.id == id)?;
        f(task);
        task.clone()
    };
    if let Err(e) = app.emit(EVENT, &task) {
        log::warn!("推送发版进度失败：{e}");
    }
    Some(task)
}

/// 一批要发的内容：每个环境一项 `(环境, 要发的行下标)`，行在 `zips` 里。
pub struct Batch {
    pub memo: String,
    pub restart: bool,
    pub serial: bool,
    pub rows: Vec<RowInput>,
    pub zips: Vec<ZipRow>,
    pub sends: Vec<(Target, Vec<usize>)>,
}

/// 登记任务并在后台开始发，立即返回初始快照。
pub fn start(app: &AppHandle, batch: Batch) -> Result<Task, AppError> {
    let task = {
        let mut guard = current();
        if guard.as_ref().is_some_and(|t| !t.finished) {
            return Err(busy());
        }
        let task = Task {
            id: SEQ.fetch_add(1, Ordering::SeqCst) + 1,
            memo: batch.memo.clone(),
            restart: batch.restart,
            serial: batch.serial,
            rows: batch.rows.clone(),
            envs: batch.sends.iter().map(|(t, _)| waiting(t)).collect(),
            finished: false,
        };
        *guard = Some(task.clone());
        task
    };
    tauri::async_runtime::spawn(run(app.clone(), task.id, Arc::new(batch)));
    Ok(task)
}

async fn run(app: AppHandle, id: u64, batch: Arc<Batch>) {
    let (app, batch) = (&app, &*batch);
    let sends = batch
        .sends
        .iter()
        .enumerate()
        .map(|(k, (t, picked))| async move {
            update(app, id, |task| task.envs[k].phase = Phase::Sending);
            let rows: Vec<&ZipRow> = picked.iter().map(|&j| &batch.zips[j]).collect();
            let body = client::submit_body(batch.memo.trim(), batch.restart, &rows);
            let reply = client::call(&t.ep, body, client::SUBMIT_TIMEOUT).await;
            let done = settle(app, t, reply);
            update(app, id, |task| task.envs[k] = done);
        })
        .collect();
    run_all(sends, batch.serial).await;
    if let Some(task) = update(app, id, |task| task.finished = true) {
        crate::notify::toast_if_away(app, &summary(&task.envs));
    }
}

/// 桌面通知文案：每个环境一句。
pub fn summary(envs: &[EnvProgress]) -> String {
    let parts: Vec<String> = envs
        .iter()
        .map(|e| match e.phase {
            Phase::Ok => format!("{} 成功", e.name),
            _ => format!("{} 失败", e.name),
        })
        .collect();
    format!("发版提交完成。{}", parts.join("；"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn 按顺序发等上一个回复_同时发一起开始_失败的不影响其它环境() {
        let run = |serial| async move {
            let lines = std::sync::Mutex::new(Vec::new());
            let log = &lines;
            let results = run_all(
                ["a", "b"]
                    .map(|id| async move {
                        log.lock().unwrap().push(format!("开始{id}"));
                        tokio::task::yield_now().await;
                        log.lock().unwrap().push(format!("结束{id}"));
                        id == "b"
                    })
                    .into(),
                serial,
            )
            .await;
            assert_eq!(results, [false, true], "a 失败了 b 照样发，结果按环境顺序");
            lines.into_inner().unwrap().join(",")
        };
        assert_eq!(run(true).await, "开始a,结束a,开始b,结束b");
        assert!(run(false).await.starts_with("开始a,开始b"));
    }

    #[test]
    fn 通知文案每个环境一句() {
        let env = |name: &str, phase| EnvProgress {
            env_id: name.into(),
            name: name.into(),
            phase,
            msg: String::new(),
            uncertain: false,
        };
        assert_eq!(
            summary(&[env("测试A", Phase::Ok), env("测试B", Phase::Failed)]),
            "发版提交完成。测试A 成功；测试B 失败"
        );
    }
}
