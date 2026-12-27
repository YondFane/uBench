use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{Emitter, Manager, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::oneshot;

const REJECTED: &str = "请先在目标窗口打开同一工作目录的会话。";
const FAILED: &str = "文件窗口未接收标签，原标签已保留。";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    path: String,
    line: Option<u32>,
    anchor: Option<String>,
    scroll_top: Option<f64>,
    scroll_left: Option<f64>,
    source: Option<bool>,
}

#[derive(Serialize, Deserialize)]
pub struct Transfer {
    directory: String,
    page: Page,
}

struct Pending {
    target: String,
    transfer: Option<Transfer>,
    reply: oneshot::Sender<Result<(), &'static str>>,
}

#[derive(Default)]
pub struct FileWindows {
    next: AtomicU32,
    roots: Mutex<HashMap<String, (String, std::path::PathBuf)>>,
    focus_order: Mutex<Vec<String>>,
    pending: Mutex<HashMap<u32, Pending>>,
}

impl FileWindows {
    pub fn focused(&self, label: &str) {
        let mut order = self.focus_order.lock().unwrap();
        order.retain(|w| w != label);
        order.push(label.to_owned());
    }

    pub fn forget(&self, label: &str) {
        self.focus_order.lock().unwrap().retain(|w| w != label);
        self.roots.lock().unwrap().remove(label);
        self.pending
            .lock()
            .unwrap()
            .retain(|_, p| p.target != label);
    }

    fn allowed(&self, label: &str, directory: &str) -> bool {
        label == "main"
            || self
                .roots
                .lock()
                .unwrap()
                .get(label)
                .is_some_and(|(d, _)| d == directory)
    }

    pub fn checked_root(&self, label: &str, directory: String) -> Result<String, String> {
        if label == "main" {
            return Ok(directory);
        }
        // A renamed or replaced project link must not redirect an existing reader.
        // 项目链接重命名或被替换时，不允许已打开的阅读窗口转向其他目录。
        let root = self
            .roots
            .lock()
            .unwrap()
            .get(label)
            .filter(|(original, _)| original == &directory)
            .map(|(_, root)| root.clone())
            .ok_or(REJECTED)?;
        if std::fs::canonicalize(&directory).ok().as_ref() != Some(&root) {
            return Err(REJECTED.into());
        }
        root.into_os_string()
            .into_string()
            .map_err(|_| REJECTED.into())
    }

    fn take(&self, label: &str, id: u32, directory: Option<String>) -> Option<Transfer> {
        let mut pending = self.pending.lock().unwrap();
        let request = pending.get_mut(&id)?;
        if request.target != label {
            return None;
        }
        let transfer = request.transfer.take()?;
        if label == "main" && directory.as_ref() != Some(&transfer.directory) {
            let _ = pending.remove(&id)?.reply.send(Err(REJECTED));
            return None;
        }
        Some(transfer)
    }

    // Taking the path reserves the transfer. Only a rendered document may retire the source tab.
    // 领取路径仅占用传输请求，目标窗口显示文档后才能移除原标签。
    fn finish(&self, label: &str, id: u32, loaded: bool) -> bool {
        let mut pending = self.pending.lock().unwrap();
        if !pending
            .get(&id)
            .is_some_and(|p| p.target == label && p.transfer.is_none())
        {
            return false;
        }
        pending
            .remove(&id)
            .unwrap()
            .reply
            .send(if loaded { Ok(()) } else { Err(FAILED) })
            .is_ok()
    }
}

// Reader windows have no session, write or shell commands and cannot change their root.
// 阅读窗口不能操作会话、写入文件、启动终端或切换工作目录。
pub fn restrict(
    handler: impl Fn(tauri::ipc::Invoke) -> bool,
) -> impl Fn(tauri::ipc::Invoke) -> bool {
    move |invoke| {
        let webview = invoke.message.webview_ref();
        let label = webview.label();
        let allowed = label == "main"
            || match invoke.message.command() {
                "file_window_take" | "file_window_finish" | "file_window_move"
                | "open_external" => true,
                "file_read" | "file_reveal" | "file_open_document" => {
                    let tauri::ipc::InvokeBody::Json(args) = invoke.message.payload() else {
                        invoke.resolver.reject(REJECTED);
                        return true;
                    };
                    args["directory"]
                        .as_str()
                        .is_some_and(|dir| webview.state::<FileWindows>().allowed(label, dir))
                }
                _ => false,
            };
        if !allowed {
            invoke.resolver.reject(REJECTED);
            return true;
        }
        handler(invoke)
    }
}

fn contains(window: &WebviewWindow, x: f64, y: f64) -> bool {
    let (Ok(origin), Ok(size)) = (window.outer_position(), window.outer_size()) else {
        return false;
    };
    (0.0..size.width as f64).contains(&(x - origin.x as f64))
        && (0.0..size.height as f64).contains(&(y - origin.y as f64))
        && window.is_visible().unwrap_or(false)
        && !window.is_minimized().unwrap_or(true)
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Destination {
    New,
    Drop,
    Main,
}

#[tauri::command]
pub async fn file_window_move(
    window: WebviewWindow,
    transfer: Transfer,
    destination: Destination,
) -> Result<(), String> {
    let app = window.app_handle();
    let state = app.state::<FileWindows>();
    if !state.allowed(window.label(), &transfer.directory) {
        return Err(REJECTED.into());
    }

    let mut drop_position = None;
    let target = match destination {
        Destination::New => None,
        Destination::Main => Some(app.get_webview_window("main").ok_or(FAILED)?),
        Destination::Drop => {
            let pos = app.cursor_position().map_err(|e| e.to_string())?;
            drop_position = Some(pos);
            let order = state.focus_order.lock().unwrap().clone();
            app.webview_windows()
                .into_values()
                .filter(|other| other.label() != window.label() && contains(other, pos.x, pos.y))
                .max_by_key(|other| {
                    (
                        order.iter().position(|label| label == other.label()),
                        other.label().to_owned(),
                    )
                })
        }
    };
    let check_window = window.clone();
    let directory = transfer.directory.clone();
    let path = transfer.page.path.clone();
    let canonical = tauri::async_runtime::spawn_blocking(move || {
        let root = check_window
            .state::<FileWindows>()
            .checked_root(check_window.label(), directory)?;
        crate::files::resolve(&root, &path).map(|(root, _)| root)
    })
    .await
    .map_err(|e| e.to_string())??;
    let id = state.next.fetch_add(1, Ordering::Relaxed);
    let label = target
        .as_ref()
        .map(|w| w.label().to_owned())
        .unwrap_or_else(|| format!("reader-{id}"));
    if target.is_some() {
        if label == window.label() || !state.allowed(&label, &transfer.directory) {
            return Err(REJECTED.into());
        }
    } else {
        state
            .roots
            .lock()
            .unwrap()
            .insert(label.clone(), (transfer.directory.clone(), canonical));
    }
    let (reply, received) = oneshot::channel();
    state.pending.lock().unwrap().insert(
        id,
        Pending {
            target: label.clone(),
            transfer: Some(transfer),
            reply,
        },
    );
    // Only the destination can claim the file. Avoid putting project paths in URLs or events.
    // 仅目标窗口可接收文件，网址和事件中不携带项目路径。
    let created = target.is_none();
    let result = async {
        let reader = if let Some(target) = target {
            target
                .emit_to(&label, "file-tab-incoming", id)
                .map_err(|e| e.to_string())?;
            target
        } else {
            let monitor = drop_position
                .as_ref()
                .and_then(|pos| app.monitor_from_point(pos.x, pos.y).ok().flatten())
                .or_else(|| window.current_monitor().ok().flatten());
            let (width, height) = monitor.as_ref().map_or((880., 720.), |monitor| {
                let area = monitor.work_area();
                reader_size(area.size.width, area.size.height, monitor.scale_factor())
            });
            let reader = WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::default())
                .title("uBench")
                .inner_size(width, height)
                .min_inner_size(width.min(420.), height.min(320.))
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?;
            if let Some(monitor) = monitor {
                let area = monitor.work_area();
                let scale = monitor.scale_factor();
                let origin = area.position;
                let size = area.size;
                let (x, y) = if let Some(pos) = drop_position {
                    (
                        place(pos.x, origin.x, size.width, width, 100., scale),
                        place(pos.y, origin.y, size.height, height, 50., scale),
                    )
                } else {
                    (
                        origin.x + ((size.width as f64 - width * scale) / 2.) as i32,
                        origin.y + ((size.height as f64 - height * scale) / 2.) as i32,
                    )
                };
                // Wayland compositors may choose the position themselves.
                // Wayland 窗口管理器可能自行决定窗口位置。
                let _ = reader.set_position(tauri::PhysicalPosition::new(x, y));
            }
            reader
        };
        match tokio::time::timeout(Duration::from_secs(10), received).await {
            Ok(Ok(Ok(()))) => {
                reader.show().map_err(|e| e.to_string())?;
                reader.unminimize().map_err(|e| e.to_string())?;
                reader.set_focus().map_err(|e| e.to_string())
            }
            Ok(Ok(Err(reason))) => Err(reason.to_string()),
            _ => Err(FAILED.to_string()),
        }
    }
    .await;
    state.pending.lock().unwrap().remove(&id);
    if created && result.is_err() {
        state.forget(&label);
        if let Some(reader) = app.get_webview_window(&label) {
            let _ = reader.destroy();
        }
    }
    result
}

#[tauri::command]
pub fn file_window_take(
    window: WebviewWindow,
    id: u32,
    directory: Option<String>,
) -> Option<Transfer> {
    let state = window.state::<FileWindows>();
    state.take(window.label(), id, directory)
}

#[tauri::command]
pub fn file_window_finish(window: WebviewWindow, id: u32, loaded: bool) -> bool {
    window
        .state::<FileWindows>()
        .finish(window.label(), id, loaded)
}

fn reader_size(width: u32, height: u32, scale: f64) -> (f64, f64) {
    // Work areas use physical pixels. Reserve room for the native frame in logical pixels.
    // 屏幕可用区域使用物理像素，换算成逻辑像素后为原生窗口边框留出空间。
    (
        (width as f64 / scale - 32.).floor().clamp(1., 880.),
        (height as f64 / scale - 64.).floor().clamp(1., 720.),
    )
}

fn place(pointer: f64, origin: i32, span: u32, extent: f64, offset: f64, scale: f64) -> i32 {
    let free = (span as f64 - extent * scale).max(0.);
    (pointer - offset * scale)
        .clamp(origin as f64, origin as f64 + free)
        .round() as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(
        state: &FileWindows,
        id: u32,
        target: &str,
    ) -> oneshot::Receiver<Result<(), &'static str>> {
        let (reply, rx) = oneshot::channel();
        let transfer = serde_json::from_str(
            r#"{"directory":"/project","page":{"path":"docs/read.md","scrollTop":130.5}}"#,
        )
        .unwrap();
        state.pending.lock().unwrap().insert(
            id,
            Pending {
                target: target.into(),
                transfer: Some(transfer),
                reply,
            },
        );
        rx
    }

    #[test]
    fn reader_is_bound_to_its_directory_and_its_own_transfer() {
        let state = FileWindows::default();
        state
            .roots
            .lock()
            .unwrap()
            .insert("reader-1".into(), ("/project".into(), "/project".into()));
        assert!(state.allowed("reader-1", "/project"));
        assert!(!state.allowed("reader-1", "/another"));
        let mut ack = request(&state, 1, "reader-1");
        assert!(state.take("reader-2", 1, None).is_none());
        assert_eq!(
            state.take("reader-1", 1, None).unwrap().page.scroll_top,
            Some(130.5)
        );
        assert_eq!(ack.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        assert!(!state.finish("main", 1, true));
        assert!(state.finish("reader-1", 1, true));
        assert!(!state.finish("reader-1", 1, true));
        assert_eq!(ack.try_recv(), Ok(Ok(())));
        assert!(state.take("reader-1", 1, None).is_none());
        let mut pending = request(&state, 2, "reader-1");
        state.forget("reader-1");
        assert!(!state.allowed("reader-1", "/project"));
        assert_eq!(
            pending.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
    }
    #[test]
    fn returning_a_tab_requires_an_active_matching_directory() {
        let state = FileWindows::default();
        let mut ack = request(&state, 1, "main");
        assert!(state.take("main", 1, Some("/different".into())).is_none());
        assert_eq!(ack.try_recv(), Ok(Err(REJECTED)));
        let mut ack = request(&state, 2, "main");
        assert!(state.take("main", 2, Some("/project".into())).is_some());
        assert!(state.finish("main", 2, true));
        assert_eq!(ack.try_recv(), Ok(Ok(())));
    }
    #[test]
    fn failed_or_interrupted_reads_never_retire_the_source() {
        let state = FileWindows::default();
        let mut reply = request(&state, 3, "reader-3");
        assert!(!state.finish("reader-3", 3, true));
        assert!(state.take("reader-3", 3, None).is_some());
        assert!(state.take("reader-3", 3, None).is_none());
        assert!(state.finish("reader-3", 3, false));
        assert_eq!(reply.try_recv(), Ok(Err(FAILED)));
        let mut reply = request(&state, 4, "reader-4");
        state.take("reader-4", 4, None).unwrap();
        state.forget("reader-4");
        assert!(!state.finish("reader-4", 4, true));
        assert_eq!(reply.try_recv(), Err(oneshot::error::TryRecvError::Closed));
        let expired = request(&state, 5, "reader-5");
        state.take("reader-5", 5, None).unwrap();
        drop(expired);
        assert!(!state.finish("reader-5", 5, true));
    }
    #[test]
    fn reader_rejects_changed_directory_targets() {
        let state = FileWindows::default();
        let here = std::env::current_dir().unwrap().canonicalize().unwrap();
        let path = here.to_str().unwrap().to_owned();
        state
            .roots
            .lock()
            .unwrap()
            .insert("reader".into(), (path.clone(), here.clone()));
        assert!(state.checked_root("reader", path.clone()).is_ok());
        state
            .roots
            .lock()
            .unwrap()
            .insert("reader".into(), (path.clone(), here.join("other")));
        assert!(state.checked_root("reader", path).is_err());
    }
    #[test]
    fn reader_fits_small_and_scaled_work_areas() {
        assert_eq!(reader_size(780, 720, 1.), (748., 656.));
        assert_eq!(reader_size(1560, 1440, 2.), (748., 656.));
        assert_eq!(reader_size(1920, 1080, 1.), (880., 720.));
        assert_eq!(reader_size(1280, 960, 1.5), (821., 576.));
    }
    #[test]
    fn placement_uses_monitor_coordinates_and_scale() {
        assert_eq!(place(1530., 0, 1540, 880., 100., 1.), 660);
        assert_eq!(place(-1920., -1920, 1920, 880., 100., 2.), -1920);
        assert_eq!(place(-800., -1920, 1920, 880., 100., 2.), -1760);
        assert_eq!(place(430., 0, 600, 880., 100., 1.), 0);
    }
}
