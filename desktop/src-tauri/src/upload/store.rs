//! 正式环境（FTP 服务器），存在 `{config_dir}/upload.json`。
//!
//! 不并进 `release.json`：两边各自整份读写，分开就不会互相冲掉。密码在系统密钥库，这里只记有没有。

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::release::error::AppError;

const FILE: &str = "upload.json";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Ftp,
    /// 显式 TLS（AUTH TLS，一般 21 端口）。隐式 FTPS 已是废弃做法，不支持。
    Ftps,
    #[default]
    Sftp,
}

impl Protocol {
    pub fn label(self) -> &'static str {
        match self {
            Protocol::Ftp => "FTP",
            Protocol::Ftps => "FTPS",
            Protocol::Sftp => "SFTP",
        }
    }
}

/// FTP 文件名编码。SFTP 一律 UTF-8，不看这个。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NameEncoding {
    /// 服务器 FEAT 里声明了 UTF8 就用 UTF-8，否则 GBK（中文 Windows 上的 FTP 服务常见）。
    #[default]
    Auto,
    Utf8,
    Gbk,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// 上传根目录，规整成以 `/` 开头、不带末尾 `/`；服务器根目录就是空串。
    pub root: String,
    #[serde(default)]
    pub encoding: NameEncoding,
    #[serde(default)]
    pub has_password: bool,
    /// 用户确认过的服务器指纹（SFTP 主机密钥 / FTPS 证书），普通 FTP 没有。
    #[serde(default)]
    pub fingerprint: Option<String>,
}

impl ServerConfig {
    /// 上传目录：`根目录/年/月日`。
    pub fn dir(&self, date_dir: &str) -> String {
        format!("{}/{date_dir}", self.root)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UploadConfig {
    pub servers: Vec<ServerConfig>,
}

/// 读配置；没有文件就是空配置，损坏时留警告后用空配置。
pub fn load(config_dir: &Path) -> UploadConfig {
    let path = config_dir.join(FILE);
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
            log::warn!("正式环境配置损坏，按空配置启动（{path:?}: {e}）");
            UploadConfig::default()
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => UploadConfig::default(),
        Err(e) => {
            log::warn!("读取正式环境配置失败，按空配置启动（{path:?}: {e}）");
            UploadConfig::default()
        }
    }
}

pub fn save(config_dir: &Path, cfg: &UploadConfig) -> Result<(), AppError> {
    crate::config::write_json(config_dir, FILE, cfg).map_err(|e| AppError::env("config.save", e))
}

/// 新增或编辑一个正式环境。`id` 为空 = 新增；`password` 为空 = 保留原来的密码。
/// `fingerprint` 是表单里当前信任的指纹（测试连接时用户确认的，或原来保存的）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    pub id: Option<String>,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: Option<String>,
    pub root: String,
    #[serde(default)]
    pub encoding: NameEncoding,
    pub fingerprint: Option<String>,
}

impl ServerInput {
    /// 密码不 trim：首尾空格可能就是密码的一部分。
    pub fn typed_password(&self) -> Option<&str> {
        self.password.as_deref().filter(|s| !s.is_empty())
    }
}

/// 校验并规整输入，得到要保存的配置（`id`、`has_password` 由调用方填）。
pub fn normalize(input: &ServerInput, others: &[ServerConfig]) -> Result<ServerConfig, AppError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::input("upload.name", "请填写环境名称，如「正式」"));
    }
    let duplicate = others
        .iter()
        .any(|s| Some(&s.id) != input.id.as_ref() && s.name.trim().eq_ignore_ascii_case(name));
    if duplicate {
        return Err(AppError::input(
            "upload.name",
            format!("已经有名为「{name}」的正式环境"),
        ));
    }
    let host = input.host.trim();
    if host.is_empty() || host.contains(['/', ' ']) {
        return Err(AppError::input(
            "upload.host",
            "请填写主机名或 IP，不带 ftp:// 和路径",
        ));
    }
    if input.port == 0 {
        return Err(AppError::input("upload.port", "端口要在 1~65535 之间"));
    }
    let user = input.user.trim();
    if user.is_empty() {
        return Err(AppError::input("upload.user", "请填写用户名"));
    }
    let root = input.root.trim().trim_end_matches('/');
    if !root.is_empty() && !root.starts_with('/') {
        return Err(AppError::input(
            "upload.root",
            "上传根目录要以 / 开头，如 /patch",
        ));
    }
    Ok(ServerConfig {
        id: String::new(),
        name: name.to_string(),
        protocol: input.protocol,
        host: host.to_string(),
        port: input.port,
        user: user.to_string(),
        root: root.to_string(),
        encoding: input.encoding,
        has_password: false,
        fingerprint: match input.protocol {
            Protocol::Ftp => None,
            _ => input.fingerprint.clone(),
        },
    })
}

/// 换了协议、主机或端口就是另一台服务器，原来确认的指纹不能沿用。
pub fn same_endpoint(a: &ServerConfig, b: &ServerConfig) -> bool {
    a.protocol == b.protocol && a.host.eq_ignore_ascii_case(&b.host) && a.port == b.port
}

pub fn find<'a>(cfg: &'a UploadConfig, id: &str) -> Result<&'a ServerConfig, AppError> {
    cfg.servers.iter().find(|s| s.id == id).ok_or_else(gone)
}

pub fn gone() -> AppError {
    AppError::input(
        "upload.serverGone",
        "这个正式环境已经不存在，请到设置里重新选择",
    )
}

pub fn new_id() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("ftp-{ms:x}")
}

/// 前端按本机日期算出「年/月日」传进来（Rust 标准库拿不到本地时区），这里只认 `2026/1229` 这种形状。
pub fn check_date_dir(dir: &str) -> Result<(), AppError> {
    let ok = dir.len() == 9
        && dir.as_bytes()[4] == b'/'
        && dir
            .bytes()
            .enumerate()
            .all(|(i, b)| i == 4 || b.is_ascii_digit());
    if ok {
        Ok(())
    } else {
        Err(AppError::internal(
            "upload.dateDir",
            format!("日期目录格式不对：{dir}"),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(protocol: Protocol, root: &str) -> ServerInput {
        ServerInput {
            id: None,
            name: " 正式A ".into(),
            protocol,
            host: " sftp-a.example ".into(),
            port: 22,
            user: " deploy ".into(),
            password: None,
            root: root.into(),
            encoding: NameEncoding::Auto,
            fingerprint: Some("SHA256:x".into()),
        }
    }

    #[test]
    fn 规整_去空白_根目录去末尾斜杠_普通_ftp_不存指纹() {
        let s = normalize(&input(Protocol::Sftp, " /patch/ "), &[]).unwrap();
        assert_eq!(
            (
                s.name.as_str(),
                s.host.as_str(),
                s.user.as_str(),
                s.root.as_str()
            ),
            ("正式A", "sftp-a.example", "deploy", "/patch")
        );
        assert_eq!(s.fingerprint.as_deref(), Some("SHA256:x"));
        assert_eq!(s.dir("2026/1229"), "/patch/2026/1229");
        let root = normalize(&input(Protocol::Ftp, "/"), &[]).unwrap();
        assert_eq!(root.dir("2026/1229"), "/2026/1229", "根目录不出现双斜杠");
        assert_eq!(root.fingerprint, None);
    }

    #[test]
    fn 输入不全或不对要报错() {
        let code = |i: ServerInput| normalize(&i, &[]).unwrap_err().code;
        assert_eq!(code(input(Protocol::Sftp, "patch")), "upload.root");
        let mut i = input(Protocol::Sftp, "");
        i.host = "ftp://h".into();
        assert_eq!(code(i), "upload.host");
        let mut i = input(Protocol::Sftp, "");
        i.port = 0;
        assert_eq!(code(i), "upload.port");
        let mut i = input(Protocol::Sftp, "");
        i.user = " ".into();
        assert_eq!(code(i), "upload.user");
        let others = [ServerConfig {
            id: "a".into(),
            name: "正式a".into(),
            ..ServerConfig::default()
        }];
        assert_eq!(
            normalize(&input(Protocol::Sftp, ""), &others)
                .unwrap_err()
                .code,
            "upload.name"
        );
    }

    #[test]
    fn 日期目录只认年斜杠月日() {
        assert!(check_date_dir("2026/1229").is_ok());
        for bad in ["2026-1229", "2026/12/29", "../../etc", "2026/122x", ""] {
            assert!(check_date_dir(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn 读写往返() {
        let dir = std::env::temp_dir().join(format!("patchdesk-upload-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir).servers.is_empty());
        let mut s = normalize(&input(Protocol::Ftps, "/patch"), &[]).unwrap();
        s.id = "ftp-1".into();
        let cfg = UploadConfig { servers: vec![s] };
        save(&dir, &cfg).unwrap();
        let back = load(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(back.servers, cfg.servers);
    }
}
