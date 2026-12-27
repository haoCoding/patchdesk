//! 重启等待：发版服务发出重启命令后，后台每 3 秒探测一次各环境的服务地址，
//! **先探到停止、再探到恢复**才算重启完成——服务端约 3 秒后才结束进程，不先确认停止
//! 会把还没停的旧进程当成「已启动」。进度用 [`EVENT`] 事件推给前端，前端不自己轮询。
//!
//! 一次提交会陆续收到多个环境的回复：每收到一个发出了重启的回复，就用 [`add`] 把该环境
//! 加进当前这一轮，并从这一刻起单独计时。不能等所有环境都回复后再一起开始——按顺序发时，
//! 先回复的环境可能在后面的环境部署期间就重启完了，开始探测时只看到「在线」，会被误判成「没有停止」。
//!
//! CLAUDE.md §8.1 六条：
//! 1. **让出点**：每轮 `tokio::time::sleep(ROUND)`；探测是有界 IO（reqwest 10 秒超时）。
//! 2. **生产端异常**：探测出错一律算「离线」，不会让循环提前退出或空转；最坏结果是
//!    「2 分钟没测到停止」或「15 分钟没测到启动」两条终态之一。
//! 3. **结束信号**：每个目标都有显式终态（[`Phase::done`]），全部到终态才退出；「全部到终态」与
//!    [`add`] 在同一把锁里判定，不会刚判完结束又加进来一个没人管的目标。
//!    取消与「被新一轮等待替换」走同一个显式分支（`RUN` 代数变了）。
//! 4. **单次成本**：每轮 ≤ 目标数（至多为配置的发版环境数）个 GET，频率 1/3 秒，外加一条事件。
//! 5. **兜底上限**：每个目标从加入起最多等 [`GIVE_UP_AFTER`]，到点判 `timeout`；
//!    同一时刻只保留一个等待任务，新一轮会让旧任务立刻退出。
//! 6. **平台分支**：纯网络与定时器，没有平台分支。

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Notify;

use super::client::{self as release_client, WaitTarget};

/// 进度事件名。
pub const EVENT: &str = "release:wait";
const ROUND: Duration = Duration::from_secs(3);
/// 这么久还没探到停止，多半是服务端没真的重启（脚本没跑起来）。
const NOT_DOWN_AFTER: Duration = Duration::from_secs(120);
const GIVE_UP_AFTER: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// 等待停止。
    Waiting,
    /// 已停止，等待启动。
    Down,
    /// 已重启。
    Up,
    /// 一直没停止，可能没有重启。
    NotDown,
    /// 停止后 15 分钟内没有启动完成。
    Timeout,
    /// 用户停止了等待。
    Cancelled,
}

impl Phase {
    pub fn done(self) -> bool {
        matches!(
            self,
            Phase::Up | Phase::NotDown | Phase::Timeout | Phase::Cancelled
        )
    }
}

/// 一次探测后的状态迁移。`elapsed` 从该环境发出重启命令（加入等待）算起。
pub fn next(phase: Phase, up: bool, elapsed: Duration) -> Phase {
    match phase {
        Phase::Waiting if !up => Phase::Down,
        Phase::Waiting if elapsed > NOT_DOWN_AFTER => Phase::NotDown,
        Phase::Down if up => Phase::Up,
        p if !p.done() && elapsed > GIVE_UP_AFTER => Phase::Timeout,
        p => p,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetState {
    pub label: String,
    pub phase: Phase,
    /// 从该环境加入等待起的用时（毫秒）；到终态后定格在终态那一刻。
    pub elapsed_ms: u64,
    /// 到达终态时的用时（毫秒）。
    pub done_ms: Option<u64>,
}

/// [`EVENT`] 的载荷。前端只认 `run` 最大的那一轮，旧轮次的事件丢弃。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitEvent {
    pub run: u64,
    pub elapsed_ms: u64,
    pub targets: Vec<TargetState>,
    pub finished: bool,
}

struct Watched {
    label: String,
    url: String,
    started: Instant,
    phase: Phase,
    done_ms: Option<u64>,
}

impl Watched {
    fn new(target: WaitTarget, started: Instant) -> Self {
        Watched {
            label: target.label,
            url: target.url,
            started,
            phase: Phase::Waiting,
            done_ms: None,
        }
    }
}

struct Run {
    id: u64,
    started: Instant,
    items: Vec<Watched>,
}

fn ms(d: Duration) -> u64 {
    d.as_millis() as u64
}

impl Run {
    fn event(&self, now: Instant, finished: bool) -> WaitEvent {
        WaitEvent {
            run: self.id,
            elapsed_ms: ms(now - self.started),
            targets: self
                .items
                .iter()
                .map(|w| TargetState {
                    label: w.label.clone(),
                    phase: w.phase,
                    elapsed_ms: w.done_ms.unwrap_or_else(|| ms(now - w.started)),
                    done_ms: w.done_ms,
                })
                .collect(),
            finished,
        }
    }

    /// 加入一个环境。同一环境又发了一次重启就原位换成新的从头等：不然横幅里会出现两个它，
    /// 旧的「没停止」还会让这一轮显示失败。原位替换不改下标，正在进行的探测结果仍对得上。
    fn join(&mut self, target: WaitTarget, now: Instant) {
        let fresh = Watched::new(target, now);
        match self.items.iter_mut().find(|w| w.url == fresh.url) {
            Some(old) => *old = fresh,
            None => self.items.push(fresh),
        }
    }

    /// 收一轮探测结果（`(下标, 是否在线)`），每个目标按自己的起点计时。返回是否全部到终态。
    fn step(&mut self, results: &[(usize, bool)], now: Instant) -> bool {
        for &(i, up) in results {
            let w = &mut self.items[i];
            let elapsed = now - w.started;
            w.phase = next(w.phase, up, elapsed);
            if w.phase.done() && w.done_ms.is_none() {
                w.done_ms = Some(ms(elapsed));
            }
        }
        self.items.iter().all(|w| w.phase.done())
    }
}

/// 当前有效的轮次。任何一次开始或取消都会加一，让正在跑的任务发现自己过期。
static RUN: AtomicU64 = AtomicU64::new(0);
/// 当前这一轮的目标。等待任务与 [`add`] 都只在锁里做内存操作，探测时不持锁。
static CURRENT: Mutex<Option<Run>> = Mutex::new(None);

fn current() -> MutexGuard<'static, Option<Run>> {
    // 锁里没有会 panic 的操作；万一中毒也照常取用，免得重启等待从此失灵。
    CURRENT.lock().unwrap_or_else(|e| e.into_inner())
}

/// 对轮次为 `run` 的那一轮做 `f`；它已经不在（被新一轮替换）时返回 `None`。
/// `f` 返回的第二项为真时把这一轮清掉。
fn with_run<T>(run: u64, f: impl FnOnce(&mut Run) -> (T, bool)) -> Option<T> {
    let mut guard = current();
    let r = guard.as_mut().filter(|r| r.id == run)?;
    let (value, clear) = f(r);
    if clear {
        *guard = None;
    }
    Some(value)
}

fn wake() -> &'static Notify {
    static WAKE: OnceLock<Notify> = OnceLock::new();
    WAKE.get_or_init(Notify::new)
}

fn is_current(run: u64) -> bool {
    RUN.load(Ordering::SeqCst) == run
}

/// 把一个已发出重启的环境加进当前这一轮；没有正在等的就开新一轮。返回轮次。
pub fn add(app: &AppHandle, target: WaitTarget) -> u64 {
    let now = Instant::now();
    let mut guard = current();
    if let Some(run) = guard.as_mut().filter(|r| is_current(r.id)) {
        run.join(target, now);
        let (id, event) = (run.id, run.event(now, false));
        drop(guard);
        emit(app, event);
        return id;
    }
    let id = RUN.fetch_add(1, Ordering::SeqCst) + 1;
    wake().notify_waiters();
    let run = Run {
        id,
        started: now,
        items: vec![Watched::new(target, now)],
    };
    let event = run.event(now, false);
    *guard = Some(run);
    drop(guard);
    emit(app, event);
    tauri::async_runtime::spawn(watch(app.clone(), id));
    id
}

/// 停止当前等待：任务在睡眠或探测中都会立刻醒来，发一条 `cancelled` 后退出。
pub fn cancel() {
    RUN.fetch_add(1, Ordering::SeqCst);
    wake().notify_waiters();
}

async fn watch(app: AppHandle, run: u64) {
    let client = match release_client::probe_client() {
        Ok(c) => c,
        Err(e) => {
            log::warn!("重启等待没能启动：{e}");
            return finish(&app, run);
        }
    };
    loop {
        // 先登记唤醒再查轮次：否则「查完还是当前、恰好此刻被取消」那一下唤醒会丢。
        let woken = wake().notified();
        tokio::pin!(woken);
        woken.as_mut().enable();
        if !is_current(run) {
            return finish(&app, run);
        }
        tokio::select! {
            _ = tokio::time::sleep(ROUND) => {}
            _ = woken.as_mut() => {}
        }
        if !is_current(run) {
            return finish(&app, run);
        }
        let Some(pending) = with_run(run, |r| {
            let pending: Vec<(usize, String)> = r
                .items
                .iter()
                .enumerate()
                .filter(|(_, w)| !w.phase.done())
                .map(|(i, w)| (i, w.url.clone()))
                .collect();
            (pending, false)
        }) else {
            return;
        };
        let probes = futures_util::future::join_all(
            pending
                .iter()
                .map(|(_, url)| release_client::is_up(&client, url)),
        );
        let woken = wake().notified();
        tokio::pin!(woken);
        woken.as_mut().enable();
        if !is_current(run) {
            return finish(&app, run);
        }
        let ups = tokio::select! {
            ups = probes => ups,
            _ = woken => return finish(&app, run),
        };
        let results: Vec<(usize, bool)> = pending.iter().map(|(i, _)| *i).zip(ups).collect();
        let Some((event, finished)) = with_run(run, |r| {
            let now = Instant::now();
            let finished = r.step(&results, now);
            ((r.event(now, finished), finished), finished)
        }) else {
            return;
        };
        if finished {
            crate::notify::toast_if_away(&app, &summary(&event.targets));
            return emit(&app, event);
        }
        emit(&app, event);
    }
}

/// 把这一轮还没到终态的目标标成「已停止等待」，发最后一条事件。
/// 已被新一轮替换时什么都不发：前端只认最新一轮，旧轮的事件反正会丢弃。
fn finish(app: &AppHandle, run: u64) {
    let event = with_run(run, |r| {
        let now = Instant::now();
        for w in r.items.iter_mut().filter(|w| !w.phase.done()) {
            w.phase = Phase::Cancelled;
        }
        (r.event(now, true), true)
    });
    if let Some(event) = event {
        emit(app, event);
    }
}

/// 最近一条进度。窗口可能被销毁重建（「关窗时释放界面内存」），前端重建后靠它恢复横幅，
/// 不能只靠事件。结束后也保留，直到用户关掉横幅（[`dismiss`]）。
static LAST: Mutex<Option<WaitEvent>> = Mutex::new(None);

fn last() -> MutexGuard<'static, Option<WaitEvent>> {
    LAST.lock().unwrap_or_else(|e| e.into_inner())
}

/// 前端挂载时取当前进度。
pub fn snapshot() -> Option<WaitEvent> {
    last().clone()
}

/// 用户关掉了已结束的横幅。还在等的不清：那样重建窗口后会看不到进度。
pub fn dismiss() {
    let mut guard = last();
    if guard.as_ref().is_some_and(|e| e.finished) {
        *guard = None;
    }
}

fn emit(app: &AppHandle, event: WaitEvent) {
    *last() = Some(event.clone());
    if let Err(e) = app.emit(EVENT, event) {
        log::warn!("推送重启等待进度失败：{e}");
    }
}

/// 托盘通知文案：每个环境一句。
pub fn summary(states: &[TargetState]) -> String {
    let parts: Vec<String> = states
        .iter()
        .map(|s| {
            let secs = s.done_ms.unwrap_or(0) / 1000;
            let what = match s.phase {
                Phase::Up => format!("已重启，用时 {} 分 {} 秒", secs / 60, secs % 60),
                Phase::NotDown => "2 分钟内没有停止，可能没有重启".to_string(),
                Phase::Timeout => "15 分钟内没有启动完成".to_string(),
                Phase::Cancelled => "已停止等待".to_string(),
                Phase::Waiting | Phase::Down => "仍在等待".to_string(),
            };
            format!("{}：{what}", s.label)
        })
        .collect();
    format!("测试环境重启结果。{}", parts.join("；"))
}
#[cfg(test)]
mod tests {
    use super::*;

    const S: fn(u64) -> Duration = Duration::from_secs;

    #[test]
    fn 先停止再启动才算重启完成() {
        assert_eq!(
            next(Phase::Waiting, true, S(3)),
            Phase::Waiting,
            "旧进程还活着不算启动"
        );
        assert_eq!(next(Phase::Waiting, false, S(6)), Phase::Down);
        assert_eq!(next(Phase::Down, false, S(60)), Phase::Down);
        assert_eq!(next(Phase::Down, true, S(200)), Phase::Up);
    }

    #[test]
    fn 两分钟没停止判可能没重启() {
        assert_eq!(
            next(Phase::Waiting, true, S(120)),
            Phase::Waiting,
            "正好 120 秒还不判"
        );
        assert_eq!(next(Phase::Waiting, true, S(121)), Phase::NotDown);
        assert_eq!(
            next(Phase::Waiting, false, S(121)),
            Phase::Down,
            "来得晚的停止仍然认"
        );
    }

    #[test]
    fn 停止后_15_分钟没启动判超时() {
        assert_eq!(next(Phase::Down, false, S(900)), Phase::Down);
        assert_eq!(next(Phase::Down, false, S(901)), Phase::Timeout);
    }

    #[test]
    fn 终态不再变化() {
        for p in [Phase::Up, Phase::NotDown, Phase::Timeout, Phase::Cancelled] {
            assert_eq!(next(p, false, S(2000)), p);
            assert_eq!(next(p, true, S(2000)), p);
        }
    }

    #[test]
    fn 通知文案每个环境一句() {
        let states = [
            TargetState {
                label: "测试A".into(),
                phase: Phase::Up,
                elapsed_ms: 221_000,
                done_ms: Some(221_000),
            },
            TargetState {
                label: "测试B".into(),
                phase: Phase::NotDown,
                elapsed_ms: 123_000,
                done_ms: Some(123_000),
            },
        ];
        assert_eq!(
            summary(&states),
            "测试环境重启结果。测试A：已重启，用时 3 分 41 秒；测试B：2 分钟内没有停止，可能没有重启"
        );
    }

    fn target(label: &str) -> WaitTarget {
        WaitTarget {
            label: label.into(),
            url: format!("http://{label}/service/patchtool"),
        }
    }

    #[test]
    fn 后加入的环境各自计时_不会因为本轮总时长超过两分钟就被误判没重启() {
        let t0 = Instant::now();
        let mut run = Run {
            id: 1,
            started: t0,
            items: vec![Watched::new(target("a"), t0)],
        };
        assert!(!run.step(&[(0, false)], t0 + S(6)));
        // 按顺序发：B 部署了 5 分钟才回复，此时 A 还没起来；B 从这一刻起单独计时。
        run.join(target("b"), t0 + S(300));
        assert!(!run.step(&[(0, false), (1, true)], t0 + S(303)));
        assert_eq!(
            run.items[1].phase,
            Phase::Waiting,
            "B 只等了 3 秒，不能按本轮已过 5 分钟判「没停止」"
        );
        assert!(!run.step(&[(0, true), (1, false)], t0 + S(350)));
        assert_eq!(
            (run.items[0].phase, run.items[1].phase),
            (Phase::Up, Phase::Down)
        );
        assert!(run.step(&[(1, true)], t0 + S(400)), "两个都到终态才结束");
        let event = run.event(t0 + S(400), true);
        assert_eq!(event.targets[0].done_ms, Some(350_000));
        assert_eq!(event.targets[1].done_ms, Some(100_000), "B 从加入算起");
        assert_eq!(event.targets[1].elapsed_ms, 100_000);
        assert_eq!(event.elapsed_ms, 400_000);
    }

    #[test]
    fn 同一环境再次重启_原位从头等_不重复出现() {
        let t0 = Instant::now();
        let mut run = Run {
            id: 1,
            started: t0,
            items: vec![Watched::new(target("a"), t0)],
        };
        run.join(target("b"), t0);
        assert!(!run.step(&[(0, true), (1, false)], t0 + S(121)));
        assert_eq!(run.items[0].phase, Phase::NotDown, "A 第一次重启没停下来");
        run.join(target("a"), t0 + S(130));
        assert_eq!(run.items.len(), 2);
        assert_eq!(
            (
                run.items[0].label.as_str(),
                run.items[0].phase,
                run.items[0].done_ms
            ),
            ("a", Phase::Waiting, None),
            "重新发的重启从头等，旧的「没停止」不再算数"
        );
    }
}
