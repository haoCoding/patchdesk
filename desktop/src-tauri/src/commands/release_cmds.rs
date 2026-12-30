//! 发版命令层：只做取配置、调 `release` 模块、改配置。协议与状态都在 `crate::release`。
//! 密钥明文只在单次命令的内存里，不回给前端。

use std::sync::Arc;

use tauri_plugin_dialog::DialogExt;

use crate::release::client::{self, Bill, Endpoint};
use crate::release::error::AppError;
use crate::release::prepare::{self, RowInput};
use crate::release::store::{self, EnvConfig, EnvInput, ReleaseConfig};
use crate::release::task::{self, Batch, EnvProgress, Target, Task};
use crate::release::{secret, wait};
use crate::state::AppState;

type State<'a> = tauri::State<'a, Arc<AppState>>;

/// 改发版配置：在写锁里改一份副本，落盘成功才替换内存，写盘失败时内存不变。
async fn edit(
    state: &AppState,
    f: impl FnOnce(&mut ReleaseConfig) -> Result<(), AppError>,
) -> Result<ReleaseConfig, AppError> {
    let mut current = state.release.write().await;
    let mut next = current.clone();
    f(&mut next)?;
    store::save(&state.config_dir, &next)?;
    *current = next.clone();
    Ok(next)
}

/// 环境列表与发送方式。配置里本来就没有密钥，可以原样给前端。
#[tauri::command]
pub async fn release_envs(state: State<'_>) -> Result<ReleaseConfig, AppError> {
    Ok(state.release.read().await.clone())
}

/// 新增或编辑环境。先存密钥再存配置：密钥存不进去就报错，不能让用户以为存上了。
#[tauri::command]
pub async fn release_env_save(
    state: State<'_>,
    input: EnvInput,
) -> Result<ReleaseConfig, AppError> {
    edit(&state, |cfg| {
        let (name, url, user) = store::normalize(&input, &cfg.envs)?;
        let id = input.id.clone().unwrap_or_else(store::new_id);
        if let Some(s) = input.typed_secret() {
            secret::save(&id, s)?;
        }
        let has_secret = input.typed_secret().is_some();
        match input.id.as_deref() {
            Some(id) => {
                let env = cfg
                    .envs
                    .iter_mut()
                    .find(|e| e.id == id)
                    .ok_or_else(store::gone)?;
                env.name = name;
                env.url = url;
                env.user = user;
                env.has_secret |= has_secret;
            }
            None => cfg.envs.push(EnvConfig {
                id,
                name,
                url,
                user,
                has_secret,
            }),
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn release_env_delete(state: State<'_>, id: String) -> Result<ReleaseConfig, AppError> {
    let cfg = edit(&state, |cfg| {
        cfg.envs.retain(|e| e.id != id);
        Ok(())
    })
    .await?;
    secret::forget(&id);
    Ok(cfg)
}

/// 测试连接：用表单里的值（可以还没保存）发一次签名的「最近发版」查询。
/// 密钥没填时用已保存的那份。
#[tauri::command]
pub async fn release_env_test(state: State<'_>, input: EnvInput) -> Result<String, AppError> {
    let others = state.release.read().await.envs.clone();
    let (name, url, user) = store::normalize(&input, &others)?;
    let secret = match (input.typed_secret(), input.id.as_deref()) {
        (Some(s), _) => s.to_string(),
        (None, Some(id)) => secret::load(id, &name)?,
        (None, None) => return Err(AppError::input("release.noSecret", "请填写个人密钥")),
    };
    let reply = client::call(
        &Endpoint { url, user, secret },
        client::recent_body(),
        client::QUICK_TIMEOUT,
    )
    .await?;
    Ok(format!("连接正常，最近有 {} 张发版单", reply.bills.len()))
}

/// 提交发版：每个环境只发「部署到」选了它或「所有环境」的行。
/// 环境、密钥、补丁包与大小全部校验通过才开始发，任何一项不过就一个都不发；
/// 开始后立即返回，进度走 `release:task` 事件。
#[tauri::command]
pub async fn release_submit(
    app: tauri::AppHandle,
    state: State<'_>,
    memo: String,
    restart: bool,
    serial: bool,
    rows: Vec<RowInput>,
) -> Result<Task, AppError> {
    let (groups, targets) = {
        let cfg = state.release.read().await;
        let groups = prepare::plan(&cfg.envs, &rows)?;
        let targets = groups
            .iter()
            .map(|(i, _)| Target::of(&cfg.envs[*i]))
            .collect::<Result<Vec<_>, _>>()?;
        (groups, targets)
    };
    let read = rows.clone();
    let zips = tauri::async_runtime::spawn_blocking(move || prepare::read_rows(&read))
        .await
        .map_err(|e| {
            AppError::internal("release.task", format!("读取补丁包的后台任务异常退出：{e}"))
        })??;
    for (t, (_, picked)) in targets.iter().zip(&groups) {
        let mine: Vec<_> = picked.iter().map(|&j| &zips[j]).collect();
        prepare::check_size(&t.name, &mine)?;
    }
    let sends = targets
        .into_iter()
        .zip(groups)
        .map(|(t, (_, picked))| (t, picked))
        .collect();
    let task = task::start(
        &app,
        Batch {
            memo,
            restart,
            serial,
            rows,
            zips,
            sends,
        },
    )?;
    if state.release.read().await.serial != serial {
        // 记住发送方式只是方便：写不进配置不影响已经开始的提交。
        if let Err(e) = edit(&state, |cfg| {
            cfg.serial = serial;
            Ok(())
        })
        .await
        {
            log::warn!("记住发版发送方式失败：{e}");
        }
    }
    Ok(task)
}

/// 当前（或最近一次已结束的）提交任务。
#[tauri::command]
pub fn release_task() -> Option<Task> {
    task::snapshot()
}

#[tauri::command]
pub fn release_task_clear() -> Result<(), AppError> {
    task::clear()
}

/// 同时重启勾选的测试环境。是否允许由服务端决定（生产环境会拒绝），客户端不按环境名猜。
#[tauri::command]
pub async fn release_restart(
    app: tauri::AppHandle,
    state: State<'_>,
    env_ids: Vec<String>,
) -> Result<Vec<EnvProgress>, AppError> {
    if env_ids.is_empty() {
        return Err(AppError::input("release.noEnv", "请勾选要重启的环境"));
    }
    let targets = {
        let cfg = state.release.read().await;
        env_ids
            .iter()
            .map(|id| Target::of(store::find(&cfg, id)?))
            .collect::<Result<Vec<_>, _>>()?
    };
    let app = &app;
    Ok(task::run_all(
        targets
            .iter()
            .map(|t| async move {
                let reply =
                    client::call(&t.ep, client::restart_body(), client::QUICK_TIMEOUT).await;
                task::settle(app, t, reply)
            })
            .collect(),
        false,
    )
    .await)
}

/// 一个环境里当前用户最近 10 张发版单，只读。
#[tauri::command]
pub async fn release_recent(state: State<'_>, env_id: String) -> Result<Vec<Bill>, AppError> {
    let target = Target::of(store::find(&*state.release.read().await, &env_id)?)?;
    Ok(
        client::call(&target.ep, client::recent_body(), client::QUICK_TIMEOUT)
            .await?
            .bills,
    )
}

#[tauri::command]
pub fn release_wait() -> Option<wait::WaitEvent> {
    wait::snapshot()
}

/// 停止等待重启（只停本机的探测，不影响服务器上的重启）。
#[tauri::command]
pub fn release_wait_cancel() {
    wait::cancel();
}

#[tauri::command]
pub fn release_wait_dismiss() {
    wait::dismiss();
}

/// 系统文件对话框选补丁包。
#[tauri::command]
pub async fn release_pick_zips(app: tauri::AppHandle) -> Result<Vec<String>, AppError> {
    pick_files(&app, "选择补丁包", Some(("补丁包", &["zip"]))).await
}

/// 系统文件对话框多选文件。对话框由后端拉起，不把 dialog 能力直接授给前端。
pub(crate) async fn pick_files(
    app: &tauri::AppHandle,
    title: &str,
    filter: Option<(&str, &[&str])>,
) -> Result<Vec<String>, AppError> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_title(title);
    if let Some((name, extensions)) = filter {
        dialog = dialog.add_filter(name, extensions);
    }
    dialog.pick_files(move |files| {
        let _ = tx.send(files.unwrap_or_default());
    });
    let files = rx
        .await
        .map_err(|_| AppError::internal("release.dialog", "文件对话框异常关闭"))?;
    Ok(files
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}
