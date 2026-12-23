pub(crate) mod codex;
pub(crate) mod data;
pub(crate) mod delivery;
mod events;
pub(crate) mod jobs;
pub(crate) mod mcp;
pub(crate) mod resources;
pub(crate) mod runtime;
mod timeline;

use std::path::{Path, PathBuf};
use tauri::Manager;

pub(crate) type Result<T> = std::result::Result<T, String>;

pub(crate) fn storage(app: &tauri::AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|err| err.to_string())?
        .join("workbench-v2"))
}

pub(crate) fn project(directory: &str) -> Result<PathBuf> {
    let path = Path::new(directory);
    if !path.is_absolute() || !path.is_dir() {
        return Err("请选择可用的本地项目目录。".into());
    }
    path.canonicalize().map_err(|error| error.to_string())
}

pub(crate) fn id(value: &str) -> Result<&str> {
    if value.len() != 36 || uuid::Uuid::parse_str(value).is_err() {
        return Err("无效的任务标识。".into());
    }
    Ok(value)
}

pub(crate) async fn background<T: Send + 'static>(
    op: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(op)
        .await
        .map_err(|error| error.to_string())?
}
