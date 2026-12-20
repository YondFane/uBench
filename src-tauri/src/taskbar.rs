use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;

#[cfg(windows)]
mod windows_appearance;

const TRAY_ID: &str = "uterm-tasks";
const OPEN_ID: &str = "taskbar-open";
const QUIT_ID: &str = "taskbar-quit";
const AUTOSTART_ID: &str = "taskbar-autostart";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum TaskState {
    Working,
    Waiting,
    Done,
    Error,
    Notice,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum AggregateStatus {
    Idle,
    Working,
    Done,
    Attention,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Labels {
    open: String,
    empty: String,
    quit: String,
    autostart: String,
    autostart_error: String,
    idle: String,
    working: String,
    needs_you: String,
    notice: String,
    done: String,
    exited: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
struct Task {
    id: String,
    title: String,
    state: TaskState,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
struct Group {
    title: String,
    tasks: Vec<Task>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Snapshot {
    status: AggregateStatus,
    labels: Labels,
    groups: Vec<Group>,
}

#[derive(Default)]
pub struct Taskbar {
    snapshot: Mutex<Option<Snapshot>>,
    sessions: Mutex<HashMap<String, String>>,
    autostart: Mutex<Autostart>,
    autostart_operation: Mutex<()>,
}

#[derive(Default)]
struct Autostart {
    item: Option<CheckMenuItem<tauri::Wry>>,
    enabled: bool,
}

pub enum AutostartRequest {
    Read,
    Set(bool),
    Toggle,
}

fn default_snapshot() -> Snapshot {
    Snapshot {
        status: AggregateStatus::Idle,
        labels: Labels {
            open: "打开 uBench".into(),
            empty: "全部处理完毕".into(),
            quit: "退出 uBench".into(),
            autostart: "开启自启动".into(),
            autostart_error: "无法设置自启动".into(),
            idle: "空闲".into(),
            working: "工作中".into(),
            needs_you: "需要你".into(),
            notice: "会话有新提醒".into(),
            done: "已完成".into(),
            exited: "任务执行失败".into(),
        },
        groups: vec![],
    }
}

fn aggregate(groups: &[Group]) -> AggregateStatus {
    let states = groups
        .iter()
        .flat_map(|group| group.tasks.iter().map(|task| task.state))
        .collect::<Vec<_>>();
    if states.iter().any(|state| {
        matches!(
            state,
            TaskState::Waiting | TaskState::Error | TaskState::Notice
        )
    }) {
        AggregateStatus::Attention
    } else if states.contains(&TaskState::Done) {
        AggregateStatus::Done
    } else if states.contains(&TaskState::Working) {
        AggregateStatus::Working
    } else {
        AggregateStatus::Idle
    }
}

fn valid_text(value: &str, maximum: usize) -> bool {
    let length = value.chars().count();
    length > 0 && length <= maximum && !value.contains('\0')
}

fn validate(snapshot: &Snapshot) -> Result<(), String> {
    if snapshot.groups.len() > 100
        || ![
            &snapshot.labels.open,
            &snapshot.labels.empty,
            &snapshot.labels.quit,
            &snapshot.labels.autostart,
            &snapshot.labels.autostart_error,
            &snapshot.labels.idle,
            &snapshot.labels.working,
            &snapshot.labels.needs_you,
            &snapshot.labels.notice,
            &snapshot.labels.done,
            &snapshot.labels.exited,
        ]
        .iter()
        .all(|value| valid_text(value, 100))
    {
        return Err("任务栏内容无效。".into());
    }
    let mut identifiers = HashSet::new();
    let mut count = 0;
    for group in &snapshot.groups {
        if !valid_text(&group.title, 200) || group.tasks.is_empty() {
            return Err("任务栏分组无效。".into());
        }
        count += group.tasks.len();
        for task in &group.tasks {
            if !valid_text(&task.id, 200)
                || !valid_text(&task.title, 200)
                || !identifiers.insert(&task.id)
            {
                return Err("任务栏会话无效。".into());
            }
        }
    }
    if count > 1000 || snapshot.status != aggregate(&snapshot.groups) {
        return Err("任务栏状态无效。".into());
    }
    Ok(())
}

fn menu_text(value: &str) -> String {
    value
        .chars()
        .map(|character| {
            if matches!(character, '\r' | '\n' | '\t') {
                ' '
            } else {
                character
            }
        })
        .collect::<String>()
        .replace('&', "&&")
}

fn state_label(state: TaskState, labels: &Labels) -> &str {
    match state {
        TaskState::Working => &labels.working,
        TaskState::Waiting => &labels.needs_you,
        TaskState::Notice => &labels.notice,
        TaskState::Done => &labels.done,
        TaskState::Error => &labels.exited,
    }
}

fn menu(
    app: &tauri::AppHandle,
    snapshot: &Snapshot,
) -> tauri::Result<(Menu<tauri::Wry>, HashMap<String, String>)> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(
        app,
        OPEN_ID,
        menu_text(&snapshot.labels.open),
        true,
        None::<&str>,
    )?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let mut sessions = HashMap::new();
    let mut item_index = 0;
    if snapshot.groups.is_empty() {
        menu.append(&MenuItem::with_id(
            app,
            "taskbar-empty",
            menu_text(&snapshot.labels.empty),
            false,
            None::<&str>,
        )?)?;
    } else {
        for (group_index, group) in snapshot.groups.iter().enumerate() {
            if group_index > 0 {
                menu.append(&PredefinedMenuItem::separator(app)?)?;
            }
            menu.append(&MenuItem::with_id(
                app,
                format!("taskbar-group-{group_index}"),
                menu_text(&group.title),
                false,
                None::<&str>,
            )?)?;
            for task in &group.tasks {
                let item_id = format!("taskbar-task-{item_index}");
                item_index += 1;
                sessions.insert(item_id.clone(), task.id.clone());
                menu.append(&MenuItem::with_id(
                    app,
                    item_id,
                    menu_text(&format!(
                        "{}: {}",
                        state_label(task.state, &snapshot.labels),
                        task.title
                    )),
                    true,
                    None::<&str>,
                )?)?;
            }
        }
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let state = app.state::<Taskbar>();
    let (item, enabled) = {
        let autostart = state
            .autostart
            .lock()
            .map_err(|error| std::io::Error::other(error.to_string()))?;
        (autostart.item.clone(), autostart.enabled)
    };
    let item = if let Some(item) = item {
        item.set_text(menu_text(&snapshot.labels.autostart))?;
        item
    } else {
        CheckMenuItem::with_id(
            app,
            AUTOSTART_ID,
            menu_text(&snapshot.labels.autostart),
            false,
            enabled,
            None::<&str>,
        )?
    };
    menu.append(&item)?;
    state
        .autostart
        .lock()
        .map_err(|error| std::io::Error::other(error.to_string()))?
        .item = Some(item);
    menu.append(&MenuItem::with_id(
        app,
        QUIT_ID,
        menu_text(&snapshot.labels.quit),
        true,
        None::<&str>,
    )?)?;
    Ok((menu, sessions))
}

fn icon(status: AggregateStatus, light: bool) -> Image<'static> {
    let image = match (status, light) {
        (AggregateStatus::Idle, true) => tauri::include_image!("icons/tray/light-idle.png"),
        (AggregateStatus::Idle, false) => tauri::include_image!("icons/tray/dark-idle.png"),
        (AggregateStatus::Working, true) => tauri::include_image!("icons/tray/light-working.png"),
        (AggregateStatus::Working, false) => tauri::include_image!("icons/tray/dark-working.png"),
        (AggregateStatus::Done, true) => tauri::include_image!("icons/tray/light-done.png"),
        (AggregateStatus::Done, false) => tauri::include_image!("icons/tray/dark-done.png"),
        (AggregateStatus::Attention, true) => {
            tauri::include_image!("icons/tray/light-attention.png")
        }
        (AggregateStatus::Attention, false) => {
            tauri::include_image!("icons/tray/dark-attention.png")
        }
    };
    #[cfg(target_os = "macos")]
    {
        // AppKit tints the black template to match the menu bar's actual background.
        // AppKit 会为黑色模板着色，以匹配菜单栏的实际背景。
        let mut pixels = image.rgba().to_vec();
        for pixel in pixels.chunks_exact_mut(4) {
            pixel[..3].fill(0);
        }
        Image::new_owned(pixels, image.width(), image.height())
    }
    #[cfg(not(target_os = "macos"))]
    image
}

fn light_theme() -> bool {
    #[cfg(windows)]
    {
        windows_appearance::light_theme()
    }
    #[cfg(not(windows))]
    {
        true
    }
}

fn tooltip(snapshot: &Snapshot) -> String {
    let status = match snapshot.status {
        AggregateStatus::Idle => &snapshot.labels.idle,
        AggregateStatus::Working => &snapshot.labels.working,
        AggregateStatus::Done => &snapshot.labels.done,
        AggregateStatus::Attention => &snapshot.labels.needs_you,
    };
    format!("uBench — {status}")
}

fn opens_window_on_tray_click(button: MouseButton) -> bool {
    button == MouseButton::Left
}

// LaunchAgents store absolute executable paths. Only migrate the entry for this bundle.
// LaunchAgent 保存绝对路径，仅迁移属于当前应用包的启动项。
#[cfg(any(target_os = "macos", test))]
fn migrate_login_agent(
    folder: &std::path::Path,
    executable: &std::path::Path,
) -> std::io::Result<()> {
    use std::{fs, io::Write};
    let old = folder.join("uTerm.plist");
    let current = folder.join("uBench.plist");
    if !old.try_exists()? || current.try_exists()? || !old.symlink_metadata()?.is_file() {
        return Ok(());
    }
    let previous = fs::read_to_string(&old)?;
    let program = format!(
        "<string>{}</string>",
        executable.with_file_name("uterm").display()
    );
    let label = "<string>uTerm</string>";
    if !previous.contains(label)
        || !previous.contains(&program)
        || !previous.contains("<string>--autostart</string>")
    {
        return Ok(());
    }
    let updated = previous
        .replacen(label, "<string>uBench</string>", 1)
        .replacen(
            &program,
            &format!("<string>{}</string>", executable.display()),
            1,
        );
    let mut tmp = tempfile::NamedTempFile::new_in(folder)?;
    tmp.write_all(updated.as_bytes())?;
    if fs::read_to_string(&old)? != previous {
        return Err(std::io::Error::other("Login item changed"));
    }
    tmp.persist_noclobber(&current)?;
    fs::remove_file(old)
}

pub async fn configure_autostart(
    app: tauri::AppHandle,
    request: AutostartRequest,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Taskbar>();
        let _operation = state
            .autostart_operation
            .lock()
            .map_err(|error| error.to_string())?;
        let manager = app.autolaunch();
        let result = (|| {
            #[cfg(target_os = "macos")]
            if !cfg!(debug_assertions) && app.config().identifier == "sh.uterm.desktop" {
                let folder = app
                    .path()
                    .home_dir()
                    .map_err(|e| e.to_string())?
                    .join("Library/LaunchAgents");
                let exe = std::env::current_exe()
                    .and_then(std::fs::canonicalize)
                    .map_err(|e| e.to_string())?;
                migrate_login_agent(&folder, &exe).map_err(|e| e.to_string())?;
            }
            let enabled = match request {
                AutostartRequest::Read => None,
                AutostartRequest::Set(enabled) => Some(enabled),
                AutostartRequest::Toggle => {
                    Some(!manager.is_enabled().map_err(|error| error.to_string())?)
                }
            };
            if let Some(enabled) = enabled {
                if enabled {
                    manager.enable()
                } else {
                    manager.disable()
                }
                .map_err(|error| error.to_string())?;
            }
            let actual = manager.is_enabled().map_err(|error| error.to_string())?;
            if enabled.is_some_and(|enabled| enabled != actual) {
                return Err("Autostart state mismatch".into());
            }
            Ok(actual)
        })();
        let actual = result
            .as_ref()
            .ok()
            .copied()
            .or_else(|| manager.is_enabled().ok());
        let (item, checked) = {
            let mut autostart = state.autostart.lock().map_err(|error| error.to_string())?;
            if let Some(actual) = actual {
                autostart.enabled = actual;
            }
            (autostart.item.clone(), autostart.enabled)
        };
        if let Some(item) = item {
            item.set_checked(checked)
                .map_err(|error| error.to_string())?;
            item.set_enabled(true).map_err(|error| error.to_string())?;
        }
        if let Some(actual) = actual {
            app.emit("autostart-changed", actual)
                .map_err(|error| error.to_string())?;
        }
        result
    })
    .await
    .map_err(|error| error.to_string())?
}

fn request_autostart(app: &tauri::AppHandle, request: AutostartRequest) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = configure_autostart(app.clone(), request).await {
            let message = app
                .state::<Taskbar>()
                .snapshot
                .lock()
                .ok()
                .and_then(|snapshot| snapshot.as_ref().map(|s| s.labels.autostart_error.clone()))
                .unwrap_or_else(|| default_snapshot().labels.autostart_error);
            app.dialog()
                .message(format!("{message}: {error}"))
                .title("uBench")
                .kind(tauri_plugin_dialog::MessageDialogKind::Error)
                .show(|_| {});
        }
    });
}

fn handle_menu(app: &tauri::AppHandle, item_id: &str) {
    if item_id == AUTOSTART_ID {
        request_autostart(app, AutostartRequest::Toggle);
        return;
    }
    if item_id == OPEN_ID {
        if let Err(error) = crate::show_main_window(app) {
            eprintln!("Show desktop: {error}");
        }
        return;
    }
    if item_id == QUIT_ID {
        app.exit(0);
        return;
    }
    let session = app
        .state::<Taskbar>()
        .sessions
        .lock()
        .ok()
        .and_then(|sessions| sessions.get(item_id).cloned());
    if let Some(session) = session {
        if let Err(error) = crate::show_main_window(app) {
            eprintln!("Show desktop: {error}");
        }
        if let Err(error) = app.emit("taskbar-session-selected", session) {
            eprintln!("Select taskbar session: {error}");
        }
    }
}

pub fn install(app: &mut tauri::App) -> tauri::Result<()> {
    let snapshot = default_snapshot();
    let (menu, _) = menu(app.handle(), &snapshot)?;
    let light = light_theme();
    TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .icon(icon(snapshot.status, light))
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip(tooltip(&snapshot))
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click { button, .. } if opens_window_on_tray_click(button)
            ) {
                if let Err(error) = crate::show_main_window(tray.app_handle()) {
                    eprintln!("Show desktop: {error}");
                }
            }
        })
        .build(app)?;
    #[cfg(windows)]
    windows_appearance::watch(app.handle().clone(), light);
    request_autostart(app.handle(), AutostartRequest::Read);
    Ok(())
}

#[tauri::command]
pub fn taskbar_sync(
    app: tauri::AppHandle,
    state: tauri::State<'_, Taskbar>,
    snapshot: Snapshot,
) -> Result<(), String> {
    validate(&snapshot)?;
    {
        let current = state.snapshot.lock().map_err(|error| error.to_string())?;
        if current.as_ref() == Some(&snapshot) {
            return Ok(());
        }
    }
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        *state.snapshot.lock().map_err(|error| error.to_string())? = Some(snapshot);
        return Ok(());
    };
    let (menu, sessions) = menu(&app, &snapshot).map_err(|error| error.to_string())?;
    tray.set_menu(Some(menu))
        .map_err(|error| error.to_string())?;
    tray.set_icon_with_as_template(
        Some(icon(snapshot.status, light_theme())),
        cfg!(target_os = "macos"),
    )
    .map_err(|error| error.to_string())?;
    tray.set_tooltip(Some(tooltip(&snapshot)))
        .map_err(|error| error.to_string())?;
    *state.sessions.lock().map_err(|error| error.to_string())? = sessions;
    *state.snapshot.lock().map_err(|error| error.to_string())? = Some(snapshot);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_agent_migration_requires_matching_bundle_and_preserves_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("uTerm.plist");
        let new = dir.path().join("uBench.plist");
        let exe = std::path::Path::new("/Applications/uTerm.app/Contents/MacOS/ubench");
        let xml = format!(
            "<string>uTerm</string><array><string>{}</string><string>--autostart</string></array>",
            exe.with_file_name("uterm").display()
        );
        std::fs::write(&old, &xml).unwrap();
        migrate_login_agent(dir.path(), std::path::Path::new("/unrelated/ubench")).unwrap();
        assert!(!new.exists());
        std::fs::write(&new, "custom").unwrap();
        migrate_login_agent(dir.path(), exe).unwrap();
        assert_eq!(std::fs::read_to_string(&new).unwrap(), "custom");
        std::fs::remove_file(&new).unwrap();
        migrate_login_agent(dir.path(), exe).unwrap();
        assert!(!old.exists());
        let current = std::fs::read_to_string(new).unwrap();
        assert!(current.contains("<string>uBench</string>"));
        assert!(current.contains(&exe.display().to_string()));
    }

    fn labels() -> Labels {
        default_snapshot().labels
    }

    fn task(id: &str, title: &str, state: TaskState) -> Task {
        Task {
            id: id.into(),
            title: title.into(),
            state,
        }
    }

    #[test]
    fn generic_reminders_use_attention_with_distinct_menu_copy() {
        let labels = labels();
        let snapshot = Snapshot {
            status: AggregateStatus::Attention,
            labels: labels.clone(),
            groups: vec![Group {
                title: "Terminal".into(),
                tasks: vec![task("notice", "Terminal", TaskState::Notice)],
            }],
        };
        assert!(validate(&snapshot).is_ok());
        assert_eq!(state_label(TaskState::Notice, &labels), "会话有新提醒");
        assert_eq!(state_label(TaskState::Error, &labels), "任务执行失败");
    }

    #[test]
    fn aggregate_prioritizes_attention_then_done_then_working() {
        let group = |tasks| Group {
            title: "Project".into(),
            tasks,
        };
        assert_eq!(aggregate(&[]), AggregateStatus::Idle);
        assert_eq!(
            aggregate(&[group(vec![task("done", "Done", TaskState::Done)])]),
            AggregateStatus::Done
        );
        assert_eq!(
            aggregate(&[group(vec![
                task("done", "Done", TaskState::Done),
                task("working", "Working", TaskState::Working),
            ])]),
            AggregateStatus::Done
        );
        assert_eq!(
            aggregate(&[group(vec![
                task("working", "Working", TaskState::Working),
                task("waiting", "Waiting", TaskState::Waiting),
            ])]),
            AggregateStatus::Attention
        );
    }

    #[test]
    fn validation_rejects_duplicates_limits_and_incorrect_aggregate() {
        let valid = Snapshot {
            status: AggregateStatus::Done,
            labels: labels(),
            groups: vec![Group {
                title: "Project".into(),
                tasks: vec![task("id", "Task", TaskState::Done)],
            }],
        };
        assert!(validate(&valid).is_ok());
        let mut duplicate = valid.clone();
        duplicate.groups[0]
            .tasks
            .push(task("id", "Another", TaskState::Done));
        assert!(validate(&duplicate).is_err());
        let mut incorrect = valid.clone();
        incorrect.status = AggregateStatus::Working;
        assert!(validate(&incorrect).is_err());
        let mut oversized = valid;
        oversized.groups[0].tasks[0].title = "x".repeat(201);
        assert!(validate(&oversized).is_err());
    }

    #[test]
    fn menu_identifiers_do_not_include_user_text() {
        let snapshot = Snapshot {
            status: AggregateStatus::Attention,
            labels: labels(),
            groups: vec![Group {
                title: "Project & tools".into(),
                tasks: vec![
                    task("same/title", "Same & title", TaskState::Waiting),
                    task("same?title", "Same & title", TaskState::Error),
                ],
            }],
        };
        assert!(validate(&snapshot).is_ok());
        assert_eq!(menu_text("A&B\nC"), "A&&B C");
        let identifiers = snapshot
            .groups
            .iter()
            .flat_map(|group| group.tasks.iter())
            .enumerate()
            .map(|(index, task)| (format!("taskbar-task-{index}"), task.id.clone()))
            .collect::<HashMap<_, _>>();
        assert_eq!(identifiers["taskbar-task-0"], "same/title");
        assert_eq!(identifiers["taskbar-task-1"], "same?title");
    }

    #[test]
    fn only_primary_tray_clicks_open_the_window() {
        assert!(opens_window_on_tray_click(MouseButton::Left));
        assert!(!opens_window_on_tray_click(MouseButton::Right));
        assert!(!opens_window_on_tray_click(MouseButton::Middle));
    }

    #[test]
    fn tray_icons_are_transparent_and_distinguish_each_status_by_shape() {
        let statuses = [
            AggregateStatus::Idle,
            AggregateStatus::Working,
            AggregateStatus::Done,
            AggregateStatus::Attention,
        ];
        let masks = |light| {
            statuses.map(|status| {
                let image = icon(status, light);
                assert_eq!((image.width(), image.height()), (32, 32));
                assert_eq!(image.rgba()[3], 0);
                assert!(image
                    .rgba()
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .any(|pixel| pixel[3] == 255));
                #[cfg(target_os = "macos")]
                assert!(image
                    .rgba()
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .all(|pixel| pixel[..3] == [0; 3]));
                image
                    .rgba()
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|pixel| pixel[3] >= 128)
                    .collect::<Vec<_>>()
            })
        };
        let light = masks(true);
        assert_eq!(light, masks(false));
        assert_eq!(light.iter().collect::<HashSet<_>>().len(), statuses.len());
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn tray_icons_use_contrasting_ink_and_colored_badges_for_both_themes() {
        for (light, ink, working, done, attention) in [
            (
                true,
                [27, 33, 41],
                [40, 91, 194],
                [18, 114, 68],
                [157, 86, 9],
            ),
            (
                false,
                [245, 245, 248],
                [151, 185, 255],
                [124, 228, 169],
                [255, 194, 125],
            ),
        ] {
            for (status, color) in [
                (AggregateStatus::Idle, ink),
                (AggregateStatus::Working, working),
                (AggregateStatus::Done, done),
                (AggregateStatus::Attention, attention),
            ] {
                let image = icon(status, light);
                let has_opaque_color = |rgb| {
                    image
                        .rgba()
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .any(|pixel| pixel[3] == 255 && pixel[..3] == rgb)
                };
                assert!(has_opaque_color(ink));
                assert!(has_opaque_color(color));
            }
        }
    }
}
