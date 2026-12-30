//! 浏览用的连接：每个 FTP 环境缓存一条，切目录、新建、改名、删除不用每次重新登录。
//! 传输另开连接（见 transfer.rs），传大文件时还能接着浏览。
//!
//! 只在阻塞线程里用：SFTP 连接自带 tokio 运行时，在异步上下文里释放会 panic。

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::remote::{self, Remote};
use super::store::ServerConfig;
use crate::release::error::AppError;

/// 闲置超过这么久就重连：SFTP 连接 60 秒没动静会被我们自己关掉（IO_TIMEOUT），
/// 不少 FTP 服务器的空闲超时也不长。重连比拿一条已断的连接报错好。
const IDLE: Duration = Duration::from_secs(30);

type Cached = (String, Box<dyn Remote>, Instant);
static POOL: Mutex<Vec<Cached>> = Mutex::new(Vec::new());

fn pool() -> MutexGuard<'static, Vec<Cached>> {
    POOL.lock().unwrap_or_else(|e| e.into_inner())
}

fn take(id: &str) -> Option<Cached> {
    let mut pool = pool();
    let i = pool.iter().position(|(k, ..)| k == id)?;
    Some(pool.swap_remove(i))
}

/// 用缓存的连接做一件事，没有或太久没用就重连。出错后丢掉这条连接，下次重连：
/// 分不清是连接断了还是操作被拒，重连一次的代价很小。出错不自动重试：删除、改名重做一遍会报不存在。
pub fn with<T>(
    s: &ServerConfig,
    password: impl FnOnce() -> Result<String, AppError>,
    f: impl FnOnce(&mut dyn Remote) -> Result<T, AppError>,
) -> Result<T, AppError> {
    let cached = take(&s.id).and_then(|(_, r, used)| (used.elapsed() < IDLE).then_some(r));
    let mut r = match cached {
        Some(r) => r,
        None => remote::open(s, &password()?)?,
    };
    let out = f(&mut *r);
    if out.is_ok() {
        pool().push((s.id.clone(), r, Instant::now()));
    }
    out
}

/// 环境改了或删了：丢掉旧连接（地址、密码、指纹都可能变了）。在阻塞线程里释放。
pub fn forget(id: &str) {
    if let Some(old) = take(id) {
        tauri::async_runtime::spawn_blocking(move || drop(old));
    }
}
