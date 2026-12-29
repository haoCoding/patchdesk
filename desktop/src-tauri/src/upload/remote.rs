//! 三种协议统一成同步接口 [`Remote`]，只在阻塞线程里用。
//!
//! - FTP / FTPS：suppaftp 的同步客户端。控制与数据连接都由这里建 TCP，好设读写超时。
//! - SFTP：russh 只有异步接口，每个连接自带一个单线程运行时，在这个阻塞线程里 `block_on`。
//!
//! 指纹：SFTP 的主机密钥和 FTPS 的证书都按「首次确认后固定」处理，指纹和保存的不一致就不连。
//! FTPS 不走 CA 校验：内网服务器多是自签名证书，固定指纹比 CA 更严；握手签名仍照常校验。

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::WebPkiSupportedAlgorithms;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use sha2::{Digest, Sha256};
use suppaftp::types::FileType;
use suppaftp::{FtpError, ImplFtpStream, RustlsConnector, Status, TlsStream};

use super::store::{NameEncoding, Protocol, ServerConfig};
use crate::release::error::AppError;

/// 这么久没有任何进展就算断了。按单次读写算，不是整个文件的总时长。
pub const IO_TIMEOUT: Duration = Duration::from_secs(60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const CHUNK: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct Stat {
    pub size: u64,
    /// 修改时间（Unix 秒）；服务器不给就没有。
    pub modified: Option<i64>,
}

pub trait Remote: Send {
    fn dir_exists(&mut self, path: &str) -> Result<bool, AppError>;
    fn make_dir(&mut self, path: &str) -> Result<(), AppError>;
    /// 文件不存在是 `Ok(None)`；查不了（断线、没权限）是 `Err`，不能当成不存在。
    fn stat(&mut self, path: &str) -> Result<Option<Stat>, AppError>;
    /// `progress` 收已发字节数，返回 `false` 就是要取消。
    fn put(
        &mut self,
        path: &str,
        src: &mut dyn Read,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), AppError>;
    fn rename(&mut self, from: &str, to: &str) -> Result<(), AppError>;
    fn remove(&mut self, path: &str) -> Result<(), AppError>;
    /// 实际用的文件名编码，给测试连接的结果看。
    fn encoding_label(&self) -> &'static str;
}

pub enum Connected {
    Ready(Box<dyn Remote>),
    /// 服务器指纹没确认过，或和保存的不一致；带上这次看到的指纹。
    Untrusted(String),
}

pub fn cancelled() -> AppError {
    AppError::input("upload.cancelled", "已取消")
}

/// 逐级建「年」「月日」两层，已存在不算错。根目录本身必须已经有：测试连接会查。
pub fn ensure_dir(r: &mut dyn Remote, root: &str, date_dir: &str) -> Result<(), AppError> {
    let mut path = root.to_string();
    for part in date_dir.split('/') {
        path = format!("{path}/{part}");
        if !r.dir_exists(&path)? {
            r.make_dir(&path)?;
        }
    }
    Ok(())
}

pub fn connect(s: &ServerConfig, password: &str) -> Result<Connected, AppError> {
    match s.protocol {
        Protocol::Ftp => {
            let ftp = suppaftp::FtpStream::connect_with_stream(tcp(s)?)
                .map_err(|e| unreachable(s, e))?
                .passive_stream_builder(data_stream);
            Ok(Connected::Ready(Box::new(Ftp::login(ftp, s, password)?)))
        }
        Protocol::Ftps => connect_ftps(s, password),
        Protocol::Sftp => Sftp::connect(s, password),
    }
}

fn unreachable(s: &ServerConfig, e: impl std::fmt::Display) -> AppError {
    AppError::unavailable(
        "upload.unreachable",
        format!("连不上「{}」（{}:{}）：{e}", s.name, s.host, s.port),
    )
}

fn login_failed(s: &ServerConfig, e: impl std::fmt::Display) -> AppError {
    AppError::input(
        "upload.login",
        format!("「{}」登录失败，用户名或密码不对：{e}", s.name),
    )
}

fn op_failed(what: &str, path: &str, e: impl std::fmt::Display) -> AppError {
    AppError::data("upload.remote", format!("{what} {path} 失败：{e}"))
}

fn with_timeouts(stream: TcpStream) -> io::Result<TcpStream> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    Ok(stream)
}

fn tcp(s: &ServerConfig) -> Result<TcpStream, AppError> {
    let addrs = (s.host.as_str(), s.port)
        .to_socket_addrs()
        .map_err(|e| unreachable(s, e))?;
    let mut last = io::Error::new(io::ErrorKind::NotFound, "解析不出地址");
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT).and_then(with_timeouts) {
            Ok(stream) => return Ok(stream),
            Err(e) => last = e,
        }
    }
    Err(unreachable(s, last))
}

/// 被动模式的数据连接也要带超时，否则服务器不回数据时会一直卡住。
fn data_stream(addr: SocketAddr) -> suppaftp::FtpResult<TcpStream> {
    TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
        .and_then(with_timeouts)
        .map_err(FtpError::ConnectionError)
}

// ─── FTP / FTPS ───

/// 中文 Windows 上的 FTP 服务常用 GBK 文件名。
#[derive(Debug)]
struct Gbk;

impl suppaftp::Encoding for Gbk {
    fn decode(&self, bytes: &[u8]) -> String {
        encoding_rs::GBK.decode(bytes).0.into_owned()
    }

    fn encode(&self, text: &str) -> io::Result<Vec<u8>> {
        match encoding_rs::GBK.encode(text) {
            (bytes, _, false) => Ok(bytes.into_owned()),
            _ => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("「{text}」里有 GBK 表示不了的字"),
            )),
        }
    }
}

struct Ftp<T: TlsStream> {
    ftp: ImplFtpStream<T>,
    utf8: bool,
}

impl<T: TlsStream + Send> Ftp<T> {
    fn login(
        mut ftp: ImplFtpStream<T>,
        s: &ServerConfig,
        password: &str,
    ) -> Result<Self, AppError> {
        ftp.login(s.user.as_str(), password).map_err(|e| match e {
            FtpError::UnexpectedResponse(_) => login_failed(s, e),
            other => unreachable(s, other),
        })?;
        // 服务器在内网 NAT 后面时 PASV 会报内网 IP，改用控制连接的对端地址。
        ftp.set_passive_nat_workaround(true);
        // 默认是 ASCII 模式，会改换行符把 zip 传坏；有些服务器在 ASCII 模式下也不让用 SIZE。
        ftp.transfer_type(FileType::Binary)
            .map_err(|e| op_failed("切换二进制传输", "", e))?;
        let utf8 = match s.encoding {
            NameEncoding::Utf8 => true,
            NameEncoding::Gbk => false,
            NameEncoding::Auto => ftp
                .feat()
                .is_ok_and(|f| f.keys().any(|k| k.eq_ignore_ascii_case("UTF8"))),
        };
        if utf8 {
            // IIS 等要显式打开；不认这条命令的服务器本来就是 UTF-8，失败可以忽略。
            let _ = ftp.opts("UTF8", Some("ON"));
        } else {
            ftp.set_encoding(Gbk);
        }
        Ok(Ftp { ftp, utf8 })
    }
}

impl<T: TlsStream + Send> Remote for Ftp<T> {
    fn dir_exists(&mut self, path: &str) -> Result<bool, AppError> {
        match self.ftp.cwd(path) {
            Ok(()) => Ok(true),
            Err(FtpError::UnexpectedResponse(_)) => Ok(false),
            Err(e) => Err(op_failed("查看目录", path, e)),
        }
    }

    fn make_dir(&mut self, path: &str) -> Result<(), AppError> {
        self.ftp
            .mkdir(path)
            .map_err(|e| op_failed("建目录", path, e))
    }

    fn stat(&mut self, path: &str) -> Result<Option<Stat>, AppError> {
        match self.ftp.size(path) {
            Ok(size) => Ok(Some(Stat {
                size: size as u64,
                modified: self
                    .ftp
                    .mdtm(path)
                    .ok()
                    // MDTM 是 UTC，直接算离 1970 年的秒数
                    .map(|t| {
                        t.duration_since(jiff::civil::datetime(1970, 1, 1, 0, 0, 0, 0))
                            .as_secs()
                    }),
            })),
            Err(FtpError::UnexpectedResponse(r)) if r.status == Status::FileUnavailable => Ok(None),
            Err(e) => Err(op_failed("查看文件", path, e)),
        }
    }

    fn put(
        &mut self,
        path: &str,
        src: &mut dyn Read,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), AppError> {
        let fail = |e: &dyn std::fmt::Display| op_failed("上传", path, e);
        let mut stream = self.ftp.put_with_stream(path).map_err(|e| fail(&e))?;
        let mut buf = vec![0; CHUNK];
        let mut sent = 0;
        loop {
            let n = src.read(&mut buf).map_err(|e| fail(&e))?;
            if n == 0 {
                break;
            }
            stream.write_all(&buf[..n]).map_err(|e| fail(&e))?;
            sent += n as u64;
            if !progress(sent) {
                // ABOR 收尾后控制连接还能用，调用方接着删临时文件。
                let _ = self.ftp.abort(stream);
                return Err(cancelled());
            }
        }
        stream.finish().map_err(|e| fail(&e))
    }

    fn rename(&mut self, from: &str, to: &str) -> Result<(), AppError> {
        self.ftp
            .rename(from, to)
            .map_err(|e| op_failed("改名", from, e))
    }

    fn remove(&mut self, path: &str) -> Result<(), AppError> {
        self.ftp.rm(path).map_err(|e| op_failed("删除", path, e))
    }

    fn encoding_label(&self) -> &'static str {
        if self.utf8 {
            "UTF-8"
        } else {
            "GBK"
        }
    }
}

fn connect_ftps(s: &ServerConfig, password: &str) -> Result<Connected, AppError> {
    let provider = rustls::crypto::ring::default_provider();
    let seen = Arc::new(Mutex::new(None));
    let pin = Pin {
        expected: s.fingerprint.clone(),
        seen: seen.clone(),
        algs: provider.signature_verification_algorithms,
    };
    // 显式指定 provider，不靠进程级默认（见 release/client.rs 里那次闪退）。
    // 数据连接用同一份配置，能复用控制连接的 TLS 会话——有些服务器强制要求。
    let config = rustls::ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|e| AppError::internal("upload.tls", e.to_string()))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(pin))
        .with_no_client_auth();
    let plain = suppaftp::RustlsFtpStream::connect_with_stream(tcp(s)?)
        .map_err(|e| unreachable(s, e))?
        .passive_stream_builder(data_stream);
    let secure = plain.into_secure(RustlsConnector::from(Arc::new(config)), &s.host);
    let seen = seen.lock().unwrap_or_else(|e| e.into_inner()).take();
    match (secure, seen) {
        (Ok(ftp), _) => Ok(Connected::Ready(Box::new(Ftp::login(ftp, s, password)?))),
        (Err(_), Some(fp)) if s.fingerprint.as_ref() != Some(&fp) => Ok(Connected::Untrusted(fp)),
        (Err(e), _) => Err(AppError::unavailable(
            "upload.tls",
            format!(
                "「{}」建立加密连接失败（服务器可能不支持 FTPS）：{e}",
                s.name
            ),
        )),
    }
}

fn fingerprint_of(der: &[u8]) -> String {
    format!(
        "SHA256:{}",
        base64::engine::general_purpose::STANDARD_NO_PAD.encode(Sha256::digest(der))
    )
}

/// 只认用户确认过的证书指纹；不认时记下看到的指纹，给用户确认。
#[derive(Debug)]
struct Pin {
    expected: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
    algs: WebPkiSupportedAlgorithms,
}

impl ServerCertVerifier for Pin {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let fp = fingerprint_of(end_entity);
        let trusted = self.expected.as_ref() == Some(&fp);
        *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = Some(fp);
        if trusted {
            Ok(ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General("服务器证书未确认".into()))
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algs)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algs)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.algs.supported_schemes()
    }
}

// ─── SFTP ───

struct HostKey {
    expected: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl russh::client::Handler for HostKey {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let fp = key
            .public_key()
            .fingerprint(russh::keys::HashAlg::Sha256)
            .to_string();
        let trusted = self.expected.as_ref() == Some(&fp);
        *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = Some(fp);
        Ok(trusted)
    }
}

struct Sftp {
    sftp: russh_sftp::client::SftpSession,
    _ssh: russh::client::Handle<HostKey>,
    /// 放最后：字段按声明顺序释放，会话要在运行时之前关掉。
    rt: tokio::runtime::Runtime,
}

fn sftp_err(what: &str, path: &str, e: russh_sftp::client::error::Error) -> AppError {
    op_failed(what, path, e)
}

fn is_missing(e: &russh_sftp::client::error::Error) -> bool {
    matches!(e, russh_sftp::client::error::Error::Status(s)
        if s.status_code == russh_sftp::protocol::StatusCode::NoSuchFile)
}

impl Sftp {
    fn connect(s: &ServerConfig, password: &str) -> Result<Connected, AppError> {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| AppError::internal("upload.runtime", e.to_string()))?;
        let seen = Arc::new(Mutex::new(None));
        let handler = HostKey {
            expected: s.fingerprint.clone(),
            seen: seen.clone(),
        };
        let mut config = russh::client::Config::default();
        config.inactivity_timeout = Some(IO_TIMEOUT);
        let config = Arc::new(config);
        let result = rt.block_on(async {
            let addr = (s.host.as_str(), s.port);
            let mut ssh = tokio::time::timeout(
                CONNECT_TIMEOUT,
                russh::client::connect(config, addr, handler),
            )
            .await
            .map_err(|_| unreachable(s, "连接超时"))?
            .map_err(|e| unreachable(s, e))?;
            let auth = ssh
                .authenticate_password(s.user.as_str(), password)
                .await
                .map_err(|e| unreachable(s, e))?;
            if !auth.success() {
                return Err(login_failed(s, "服务器拒绝了密码登录"));
            }
            let channel = ssh
                .channel_open_session()
                .await
                .map_err(|e| unreachable(s, e))?;
            channel
                .request_subsystem(true, "sftp")
                .await
                .map_err(|e| unreachable(s, e))?;
            let sftp = russh_sftp::client::SftpSession::new(channel.into_stream())
                .await
                .map_err(|e| unreachable(s, format!("服务器没有开 SFTP：{e}")))?;
            sftp.set_timeout(IO_TIMEOUT.as_secs());
            Ok((ssh, sftp))
        });
        let seen = seen.lock().unwrap_or_else(|e| e.into_inner()).take();
        match (result, seen) {
            (Ok((ssh, sftp)), _) => Ok(Connected::Ready(Box::new(Sftp {
                sftp,
                _ssh: ssh,
                rt,
            }))),
            (Err(_), Some(fp)) if s.fingerprint.as_ref() != Some(&fp) => {
                Ok(Connected::Untrusted(fp))
            }
            (Err(e), _) => Err(e),
        }
    }
}

impl Remote for Sftp {
    fn dir_exists(&mut self, path: &str) -> Result<bool, AppError> {
        match self.rt.block_on(self.sftp.metadata(path)) {
            Ok(m) => Ok(m.is_dir()),
            Err(e) if is_missing(&e) => Ok(false),
            Err(e) => Err(sftp_err("查看目录", path, e)),
        }
    }

    fn make_dir(&mut self, path: &str) -> Result<(), AppError> {
        self.rt
            .block_on(self.sftp.create_dir(path))
            .map_err(|e| sftp_err("建目录", path, e))
    }

    fn stat(&mut self, path: &str) -> Result<Option<Stat>, AppError> {
        match self.rt.block_on(self.sftp.metadata(path)) {
            Ok(m) => Ok(Some(Stat {
                size: m.size.unwrap_or(0),
                modified: m.mtime.map(i64::from),
            })),
            Err(e) if is_missing(&e) => Ok(None),
            Err(e) => Err(sftp_err("查看文件", path, e)),
        }
    }

    fn put(
        &mut self,
        path: &str,
        src: &mut dyn Read,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<(), AppError> {
        use tokio::io::AsyncWriteExt;
        let sftp = &self.sftp;
        self.rt.block_on(async {
            let fail = |e: &dyn std::fmt::Display| op_failed("上传", path, e);
            let mut file = sftp.create(path).await.map_err(|e| fail(&e))?;
            let mut buf = vec![0; CHUNK];
            let mut sent = 0;
            loop {
                let n = src.read(&mut buf).map_err(|e| fail(&e))?;
                if n == 0 {
                    break;
                }
                tokio::time::timeout(IO_TIMEOUT, file.write_all(&buf[..n]))
                    .await
                    .map_err(|_| fail(&"服务器 60 秒没有响应"))?
                    .map_err(|e| fail(&e))?;
                sent += n as u64;
                if !progress(sent) {
                    let _ = file.shutdown().await;
                    return Err(cancelled());
                }
            }
            file.shutdown().await.map_err(|e| fail(&e))
        })
    }

    fn rename(&mut self, from: &str, to: &str) -> Result<(), AppError> {
        self.rt
            .block_on(self.sftp.rename(from, to))
            .map_err(|e| sftp_err("改名", from, e))
    }

    fn remove(&mut self, path: &str) -> Result<(), AppError> {
        self.rt
            .block_on(self.sftp.remove_file(path))
            .map_err(|e| sftp_err("删除", path, e))
    }

    fn encoding_label(&self) -> &'static str {
        "UTF-8"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gbk_编码中文文件名_表示不了的报错() {
        use suppaftp::Encoding;
        let bytes = Gbk.encode("STOR 7691_采购.zip\r\n").unwrap();
        assert_eq!(&bytes[..10], b"STOR 7691_");
        assert_eq!(
            &bytes[10..14],
            [0xB2, 0xC9, 0xB9, 0xBA],
            "「采购」的 GBK 编码"
        );
        assert_eq!(Gbk.decode(&bytes), "STOR 7691_采购.zip\r\n");
        assert!(Gbk.encode("😀.zip").is_err());
    }

    #[test]
    fn 证书指纹是_sha256_base64() {
        assert_eq!(
            fingerprint_of(b""),
            "SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU"
        );
    }
}
