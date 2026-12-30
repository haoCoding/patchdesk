//! 个人密钥存系统密钥库（Windows 凭据管理器 / macOS 钥匙串），按环境 id 存一条。
//!
//! 明文只在单次命令的内存里，不写配置文件、不回给前端、不进日志。
//! 单测不碰这里：真密钥库在 CI 的 macOS 上会弹授权，往返靠「存 → 退出 → 重开 → 能查询」实测。

use super::error::AppError;

const SERVICE: &str = concat!(env!("CARGO_PKG_NAME"), ".release");

fn entry(env_id: &str) -> Result<keyring::Entry, AppError> {
    keyring::Entry::new(SERVICE, env_id)
        .map_err(|e| AppError::env("release.keyring", format!("系统密钥库不可用：{e}")))
}

pub fn save(env_id: &str, secret: &str) -> Result<(), AppError> {
    entry(env_id)?
        .set_password(secret)
        .map_err(|e| AppError::env("release.secretSave", format!("密钥没能存进系统密钥库：{e}")))
}

pub fn load(env_id: &str, env_name: &str) -> Result<String, AppError> {
    entry(env_id)?.get_password().map_err(|e| match e {
        keyring::Error::NoEntry => AppError::input(
            "release.noSecret",
            format!("发版环境「{env_name}」还没有设置个人密钥"),
        )
        .with_hint("到设置 · 发版环境里重新填写密钥"),
        other => AppError::env(
            "release.secretUnreadable",
            format!("读不出发版环境「{env_name}」的密钥：{other}"),
        ),
    })
}

/// FTP 环境的密码。和个人密钥存在同一个 service 下，靠 id 前缀（`ftp-` / `rel-`）区分。
pub fn load_password(server_id: &str, name: &str) -> Result<String, AppError> {
    entry(server_id)?.get_password().map_err(|e| match e {
        keyring::Error::NoEntry => AppError::input(
            "upload.noPassword",
            format!("FTP 环境「{name}」还没有保存密码"),
        )
        .with_hint("到设置 · FTP 里重新填写密码"),
        other => AppError::env(
            "upload.passwordUnreadable",
            format!("读不出 FTP 环境「{name}」的密码：{other}"),
        ),
    })
}

/// 删环境时顺手清掉。删不掉只留日志：环境已经从配置里移除，残留的一条不会再被读到。
pub fn forget(env_id: &str) {
    let result = entry(env_id).and_then(|e| match e.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::env("release.secretForget", e.to_string())),
    });
    if let Err(e) = result {
        log::warn!("清理发版密钥失败：{e}");
    }
}
