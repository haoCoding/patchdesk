//! 桌面通知。notifications feature 关闭时为 no-op，门控集中在这一处，调用点不写 `#[cfg]`。

use tauri::Manager;
#[cfg(feature = "notifications")]
use tauri_plugin_notification::NotificationExt;

#[cfg(feature = "notifications")]
pub fn toast(handle: &tauri::AppHandle, body: &str) {
    // 失败必须留痕：插件 desktop 侧 permission_state() 硬编码返回 Granted，
    // 查不出真实授权状态——show() 的 Err 是唯一信号，`let _ =` 吞掉会静默。
    if let Err(e) = handle
        .notification()
        .builder()
        .title(crate::branding::APP_DISPLAY_NAME)
        .body(body)
        .show()
    {
        log::warn!("桌面通知发送失败：{e}");
    }
}

/// feature 关闭时什么都不做：调用方不能把通知当成结果的唯一出口，界面上必须另有展示。
#[cfg(not(feature = "notifications"))]
pub fn toast(_handle: &tauri::AppHandle, _body: &str) {}

/// 主窗口不在前台（隐藏、已销毁、在后面）才发：在前台时界面上的提示已经够了。
pub fn toast_if_away(handle: &tauri::AppHandle, body: &str) {
    let focused = handle
        .get_webview_window("main")
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false);
    if !focused {
        toast(handle, body);
    }
}
