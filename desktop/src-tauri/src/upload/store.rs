//! FTP 环境（FTP / FTPS / SFTP 服务器）和同名文件处理方式，存在 `{config_dir}/upload.json`。
//!
//! 不并进 `release.json`：两边各自整份读写，分开就不会互相冲掉。密码在系统密钥库，这里只记有没有。

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::paths::check_suffix;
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
    /// 默认目录（打开时远程栏先进入的目录），规整成以 `/` 开头、不带末尾 `/`；服务器根目录就是空串。
    /// 字段名沿用旧版的 `root`，已有配置不用迁移。
    pub root: String,
    /// 本地默认目录：第一次打开这个环境时左栏进入的目录，左栏「默认目录」按钮也回到这里。空串 = 用户目录。
    #[serde(default)]
    pub local_dir: String,
    #[serde(default)]
    pub encoding: NameEncoding,
    /// 上传文件名后缀模板，如 `_张三_YYYY-MM-DD`：前端按本机时间渲染后插在每个上传文件的扩展名前。空串 = 不改名。
    #[serde(default)]
    pub upload_suffix: String,
    /// 启用今天目录：一键上传传到「默认目录/年-月-日」并显示「今天」按钮；关闭则直接传到默认目录。
    /// 老配置没有这个字段时按开启，保持原来的行为。
    #[serde(default = "enabled")]
    pub today_dir: bool,
    #[serde(default)]
    pub quick_target: QuickTarget,
    #[serde(default)]
    pub has_password: bool,
    /// 用户确认过的服务器指纹（SFTP 主机密钥 / FTPS 证书），普通 FTP 没有。
    #[serde(default)]
    pub fingerprint: Option<String>,
}

impl ServerConfig {
    /// 默认目录，空串就是服务器根目录 `/`。
    pub fn home(&self) -> &str {
        if self.root.is_empty() {
            "/"
        } else {
            &self.root
        }
    }
}

/// 一键上传（FTP 页上方拖放区）传到哪里。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuickTarget {
    /// 默认目录/年-月-日，要启用今天目录。
    #[default]
    Today,
    /// 默认目录。
    Home,
    /// 右栏当前所在的目录。
    Current,
}

/// 上传或下载时目标位置已有同名文件怎么办。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConflictPolicy {
    /// 传之前弹窗逐个选，默认跳过。
    #[default]
    Ask,
    Overwrite,
    Skip,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UploadConfig {
    pub servers: Vec<ServerConfig>,
    pub conflict: ConflictPolicy,
}

/// 读配置；没有文件就是空配置，损坏时留警告后用空配置。
pub fn load(config_dir: &Path) -> UploadConfig {
    let path = config_dir.join(FILE);
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
            log::warn!("FTP 配置损坏，按空配置启动（{path:?}: {e}）");
            UploadConfig::default()
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => UploadConfig::default(),
        Err(e) => {
            log::warn!("读取 FTP 配置失败，按空配置启动（{path:?}: {e}）");
            UploadConfig::default()
        }
    }
}

pub fn save(config_dir: &Path, cfg: &UploadConfig) -> Result<(), AppError> {
    crate::config::write_json(config_dir, FILE, cfg).map_err(|e| AppError::env("config.save", e))
}

/// 新增或编辑一个 FTP 环境。`id` 为空 = 新增；`password` 为空 = 保留原来的密码。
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
    pub local_dir: String,
    #[serde(default)]
    pub encoding: NameEncoding,
    #[serde(default)]
    pub upload_suffix: String,
    #[serde(default = "enabled")]
    pub today_dir: bool,
    #[serde(default)]
    pub quick_target: QuickTarget,
    pub fingerprint: Option<String>,
}

fn enabled() -> bool {
    true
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
        return Err(AppError::input("upload.name", "请填写名称，如「生产」"));
    }
    let duplicate = others
        .iter()
        .any(|s| Some(&s.id) != input.id.as_ref() && s.name.trim().eq_ignore_ascii_case(name));
    if duplicate {
        return Err(AppError::input(
            "upload.name",
            format!("已经有名为「{name}」的 FTP 环境"),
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
            "默认目录要以 / 开头，如 /patch",
        ));
    }
    // 不要求目录现在就存在：可能在没插上的 U 盘或网络盘上，打开时左栏会报不存在
    let local_dir = input.local_dir.trim();
    if !local_dir.is_empty() && !Path::new(local_dir).is_absolute() {
        return Err(AppError::input(
            "upload.localDir",
            "本地默认目录要写完整路径，如 D:\\patch",
        ));
    }
    // 不 trim：后缀里的空格可能是有意的
    check_suffix(&input.upload_suffix)?;
    Ok(ServerConfig {
        id: String::new(),
        name: name.to_string(),
        protocol: input.protocol,
        host: host.to_string(),
        port: input.port,
        user: user.to_string(),
        root: root.to_string(),
        local_dir: local_dir.to_string(),
        encoding: input.encoding,
        upload_suffix: input.upload_suffix.clone(),
        today_dir: input.today_dir,
        // 今天目录关了就没有「今天」可传，退回默认目录
        quick_target: match input.quick_target {
            QuickTarget::Today if !input.today_dir => QuickTarget::Home,
            t => t,
        },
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
    AppError::input("upload.serverGone", "这个 FTP 环境已经不存在，请刷新后重选")
}

pub fn new_id() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("ftp-{ms:x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(protocol: Protocol, root: &str) -> ServerInput {
        ServerInput {
            id: None,
            name: " 生产A ".into(),
            protocol,
            host: " sftp-a.example ".into(),
            port: 22,
            user: " deploy ".into(),
            password: None,
            root: root.into(),
            local_dir: String::new(),
            encoding: NameEncoding::Auto,
            upload_suffix: String::new(),
            today_dir: true,
            quick_target: QuickTarget::Today,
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
            ("生产A", "sftp-a.example", "deploy", "/patch")
        );
        assert_eq!(s.fingerprint.as_deref(), Some("SHA256:x"));
        assert_eq!(s.home(), "/patch");
        let root = normalize(&input(Protocol::Ftp, "/"), &[]).unwrap();
        assert_eq!((root.root.as_str(), root.home()), ("", "/"));
        assert_eq!(root.fingerprint, None);
        let abs = std::env::temp_dir().to_string_lossy().into_owned();
        let mut i = input(Protocol::Sftp, "");
        i.local_dir = format!(" {abs} ");
        assert_eq!(normalize(&i, &[]).unwrap().local_dir, abs);
        let mut i = input(Protocol::Sftp, "");
        i.today_dir = false;
        assert_eq!(normalize(&i, &[]).unwrap().quick_target, QuickTarget::Home);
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
        let mut i = input(Protocol::Sftp, "");
        i.local_dir = "patch".into();
        assert_eq!(code(i), "upload.localDir");
        let mut i = input(Protocol::Sftp, "");
        i.upload_suffix = "_HH:mm".into();
        assert_eq!(code(i), "upload.badSuffix");
        let others = [ServerConfig {
            id: "a".into(),
            name: "生产a".into(),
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
    fn 老配置没有今天目录开关_按开启() {
        let s: ServerConfig = serde_json::from_str(
            r#"{"id":"a","name":"n","protocol":"sftp","host":"h","port":22,"user":"u","root":""}"#,
        )
        .unwrap();
        assert!(s.today_dir);
        assert_eq!(s.upload_suffix, "");
    }

    #[test]
    fn 读写往返_旧配置没有同名处理方式时按询问() {
        let dir = std::env::temp_dir().join(format!("patchdesk-upload-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(load(&dir).servers.is_empty());
        let mut s = normalize(&input(Protocol::Ftps, "/patch"), &[]).unwrap();
        s.id = "ftp-1".into();
        let cfg = UploadConfig {
            servers: vec![s],
            conflict: ConflictPolicy::Skip,
        };
        save(&dir, &cfg).unwrap();
        let back = load(&dir);
        assert_eq!(back.servers, cfg.servers);
        assert_eq!(back.conflict, ConflictPolicy::Skip);
        std::fs::write(dir.join(FILE), r#"{"servers":[]}"#).unwrap();
        assert_eq!(load(&dir).conflict, ConflictPolicy::Ask);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
