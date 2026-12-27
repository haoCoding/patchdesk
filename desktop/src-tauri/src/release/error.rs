//! 发版命令的结构化错误，过 IPC 时序列化成 `{ code, class, detail, hint? }` 对象。
//!
//! 壳子其余命令返 `Result<_, String>`；发版这边前端要按 `code` 分流（比如只有
//! `release.unreachable` 能确定「没建单」），字符串只能靠正则猜，所以单独给一个类型。
//! `code` 是契约，发布后不改字面值；`detail` 是给人看的证据。

use std::fmt;

/// 错误的性质，前端据此决定呈现方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorClass {
    /// 用户输入不对：改一下就能成功。
    Input,
    /// 本机环境：没权限、文件不在、密钥库不可用。
    Environment,
    /// 外部服务没响应：连不上、超时、HTTP 非 200。
    Unavailable,
    /// 服务端返回了拒绝或看不懂的内容。
    Data,
    /// 不该发生：是我们的 bug。
    Internal,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: &'static str,
    pub class: ErrorClass,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

impl AppError {
    pub fn new(code: &'static str, class: ErrorClass, detail: impl Into<String>) -> Self {
        Self {
            code,
            class,
            detail: detail.into(),
            hint: None,
        }
    }

    pub fn input(code: &'static str, detail: impl Into<String>) -> Self {
        Self::new(code, ErrorClass::Input, detail)
    }

    pub fn env(code: &'static str, detail: impl Into<String>) -> Self {
        Self::new(code, ErrorClass::Environment, detail)
    }

    pub fn unavailable(code: &'static str, detail: impl Into<String>) -> Self {
        Self::new(code, ErrorClass::Unavailable, detail)
    }

    pub fn data(code: &'static str, detail: impl Into<String>) -> Self {
        Self::new(code, ErrorClass::Data, detail)
    }

    pub fn internal(code: &'static str, detail: impl Into<String>) -> Self {
        Self::new(code, ErrorClass::Internal, detail)
    }

    pub fn with_hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    /// io 错误补一句「在做什么」。
    pub fn io(what: &str, e: std::io::Error) -> Self {
        Self::env("io", format!("{what}：{e}"))
    }
}

/// 只输出 `detail`：日志里不该出现给机器查表用的 code。
impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.detail)
    }
}

impl std::error::Error for AppError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 序列化成驼峰对象_没有建议时不带_hint() {
        let json = serde_json::to_value(
            AppError::unavailable("release.unreachable", "连不上").with_hint("检查地址"),
        )
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({"code":"release.unreachable","class":"unavailable","detail":"连不上","hint":"检查地址"})
        );
        let json = serde_json::to_value(AppError::input("release.noRows", "x")).unwrap();
        assert!(json.get("hint").is_none(), "实测 {json}");
    }
}
