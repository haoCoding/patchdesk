//! 发版业务：把补丁 zip 提交到各测试环境的 NC 发版服务（`/service/patchtool`）。
//!
//! - `client`：协议、签名与 HTTP（协议见 `docs/发版服务协议说明.md`）
//! - `store` / `secret`：环境配置与系统密钥库
//! - `prepare`：提交前的分组与校验
//! - `task` / `wait`：提交任务与重启等待，状态都由后端持有，窗口重建后可恢复
//!
//! client / wait / prepare 移植自 NC Forge（MIT，Copyright (c) 2026 nc-forge contributors）。

pub mod client;
pub mod error;
pub mod prepare;
pub mod secret;
pub mod store;
pub mod task;
pub mod wait;
