//! 发版环境与发送方式，存在 `{config_dir}/release.json`。
//!
//! 不并进壳子的 `config.json`：设置页保存时把前端缓存的整份 `AppConfig` 写回去，
//! 两者放在一起，切一下「开机自启」就可能用旧缓存冲掉刚改的环境。
//! 密钥不在这里，在系统密钥库（见 `secret.rs`）；这里只记有没有。

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::client::SERVICE_PATH;
use super::error::AppError;

const FILE: &str = "release.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnvConfig {
    pub id: String,
    pub name: String,
    /// 规整后的地址：`http(s)://主机:端口`，不带末尾 `/` 与服务路径。
    pub url: String,
    pub user: String,
    #[serde(default)]
    pub has_secret: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReleaseConfig {
    pub envs: Vec<EnvConfig>,
    /// 上次提交选的是「按顺序发」（默认同时发）。
    pub serial: bool,
}

/// 读配置；没有文件就是空配置，损坏时留警告后用空配置。
pub fn load(config_dir: &Path) -> ReleaseConfig {
    let path = config_dir.join(FILE);
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
            log::warn!("发版配置损坏，按空配置启动（{path:?}: {e}）");
            ReleaseConfig::default()
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => ReleaseConfig::default(),
        Err(e) => {
            log::warn!("读取发版配置失败，按空配置启动（{path:?}: {e}）");
            ReleaseConfig::default()
        }
    }
}

pub fn save(config_dir: &Path, cfg: &ReleaseConfig) -> Result<(), AppError> {
    crate::config::write_json(config_dir, FILE, cfg).map_err(|e| AppError::env("config.save", e))
}

/// 新增或编辑一个环境。`id` 为空 = 新增；`secret` 为空 = 保留原来的密钥。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvInput {
    pub id: Option<String>,
    pub name: String,
    pub url: String,
    pub user: String,
    pub secret: Option<String>,
}

impl EnvInput {
    pub fn typed_secret(&self) -> Option<&str> {
        self.secret
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }
}

/// 校验并规整输入：去空白、地址去掉末尾 `/` 和误粘的服务路径。返回 `(名称, 地址, 用户)`。
pub fn normalize(
    input: &EnvInput,
    others: &[EnvConfig],
) -> Result<(String, String, String), AppError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::input(
            "release.envName",
            "请填写环境名称，如「测试」",
        ));
    }
    let duplicate = others
        .iter()
        .any(|e| Some(&e.id) != input.id.as_ref() && e.name.trim().eq_ignore_ascii_case(name));
    if duplicate {
        return Err(AppError::input(
            "release.envName",
            format!("已经有名为「{name}」的环境"),
        ));
    }
    let url = input.url.trim().trim_end_matches('/');
    let url = url
        .strip_suffix(SERVICE_PATH)
        .unwrap_or(url)
        .trim_end_matches('/');
    let lower = url.to_ascii_lowercase();
    let host = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"));
    if host.is_none_or(str::is_empty) {
        return Err(AppError::input(
            "release.envUrl",
            "服务地址要以 http:// 或 https:// 开头，如 http://主机:端口",
        ));
    }
    let user = input.user.trim();
    if user.is_empty() {
        return Err(AppError::input("release.envUser", "请填写 NC 用户编码"));
    }
    Ok((name.to_string(), url.to_string(), user.to_string()))
}

pub fn find<'a>(cfg: &'a ReleaseConfig, id: &str) -> Result<&'a EnvConfig, AppError> {
    cfg.envs.iter().find(|e| e.id == id).ok_or_else(gone)
}

pub fn gone() -> AppError {
    AppError::input(
        "release.envGone",
        "这个发版环境已经不存在，请到设置里重新选择",
    )
}

pub fn new_id() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("rel-{ms:x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(id: Option<&str>, name: &str, url: &str, user: &str) -> EnvInput {
        EnvInput {
            id: id.map(str::to_string),
            name: name.into(),
            url: url.into(),
            user: user.into(),
            secret: None,
        }
    }

    #[test]
    fn 地址去掉末尾斜杠和误粘的服务路径() {
        let (name, url, user) = normalize(
            &input(
                None,
                " 测试 ",
                " http://h:8080/service/patchtool/ ",
                " dev01 ",
            ),
            &[],
        )
        .unwrap();
        assert_eq!(
            (name.as_str(), url.as_str(), user.as_str()),
            ("测试", "http://h:8080", "dev01")
        );
    }

    #[test]
    fn 输入不全或地址不对要报错() {
        let code = |i: EnvInput| normalize(&i, &[]).unwrap_err().code;
        assert_eq!(code(input(None, " ", "http://h", "u")), "release.envName");
        assert_eq!(code(input(None, "测试", "h:8080", "u")), "release.envUrl");
        assert_eq!(code(input(None, "测试", "http://", "u")), "release.envUrl");
        assert_eq!(code(input(None, "测试", "http://h", "")), "release.envUser");
    }

    #[test]
    fn 名称不能与别的环境重复_但编辑自己可以() {
        let others = [EnvConfig {
            id: "a".into(),
            name: "Test".into(),
            ..EnvConfig::default()
        }];
        assert_eq!(
            normalize(&input(None, "test", "http://h", "u"), &others)
                .unwrap_err()
                .code,
            "release.envName"
        );
        assert!(normalize(&input(Some("a"), "test", "http://h", "u"), &others).is_ok());
    }

    #[test]
    fn 读写往返_文件不存在是空配置() {
        let dir = std::env::temp_dir().join(format!("patchdesk-release-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir).envs.is_empty());
        let cfg = ReleaseConfig {
            envs: vec![EnvConfig {
                id: "a".into(),
                name: "测试A".into(),
                url: "http://h".into(),
                user: "u".into(),
                has_secret: true,
            }],
            serial: true,
        };
        save(&dir, &cfg).unwrap();
        let back = load(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(back.envs, cfg.envs);
        assert!(back.serial);
    }
}
