#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use tauri::{Emitter, Manager};
mod agent_install;
mod agents;
mod api;
mod control;
mod database;
mod database_components;
mod directory_workspaces;
#[cfg(target_os = "macos")]
mod dock_icon;
mod downloads;
mod file_windows;
mod files;
mod frontend;
mod git;
mod github;
mod global_agent_config;
mod hosting;
mod java;
mod java_components;
mod navigation;
mod notes;
mod project_search;
mod projects;
mod python;
mod redis;
mod redis_credentials;
mod search_task;
mod services;
mod sessions;
mod ssh;
mod ssh_auth;
mod ssh_tunnels;
mod taskbar;
mod updates;
mod workbench;

#[tauri::command]
async fn autostart_configure(app: tauri::AppHandle, enabled: Option<bool>) -> Result<bool, String> {
    taskbar::configure_autostart(
        app,
        enabled.map_or(
            taskbar::AutostartRequest::Read,
            taskbar::AutostartRequest::Set,
        ),
    )
    .await
}

pub(crate) fn show_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.show().map_err(|error| error.to_string())?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(windows)]
#[tauri::command]
fn windows_system_menu(window: tauri::WebviewWindow) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, SC_KEYMENU, WM_SYSCOMMAND};

    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    // Post the native Alt+Space command without starting a menu loop in the IPC call.
    // 投递原生 Alt+Space 命令，避免在 IPC 调用中启动菜单消息循环。
    if unsafe { PostMessageW(hwnd.0, WM_SYSCOMMAND, SC_KEYMENU as usize, ' ' as isize) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}

#[derive(Serialize)]
struct RuntimeInfo {
    platform: &'static str,
    architecture: &'static str,
    version: String,
    home: String,
    agents: Vec<String>,
    agent_definitions: Vec<utermd_local::agents::AgentDefinition>,
    debug: bool,
    chat_directory: String,
}

#[tauri::command]
fn runtime_info(app: tauri::AppHandle) -> Result<RuntimeInfo, String> {
    let chats = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("chats");
    std::fs::create_dir_all(&chats).map_err(|error| error.to_string())?;
    let definitions = utermd_local::agents::read(
        &app.path()
            .app_data_dir()
            .map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    let configuration = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    let mut available: Vec<String> = utermd_local::agents::BUILTIN_AGENTS
        .iter()
        .map(|id| String::from(*id))
        .chain(definitions.iter().map(|item| item.id.clone()))
        .collect();
    available.sort();
    available.dedup();
    available.retain(|id| utermd_local::agents::resolve(&configuration, id).is_ok());
    Ok(RuntimeInfo {
        agents: available,
        agent_definitions: definitions,
        debug: cfg!(debug_assertions),
        chat_directory: chats.to_str().ok_or("聊天目录名称无法转换为文本。")?.into(),
        platform: std::env::consts::OS,
        architecture: std::env::consts::ARCH,
        version: app.package_info().version.to_string(),
        home: std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default(),
    })
}

#[tauri::command]
async fn select_project_directory(
    window: tauri::WebviewWindow,
    directory: String,
    title: Option<String>,
    single: Option<bool>,
) -> Result<Option<Vec<String>>, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(title.as_deref().unwrap_or("Choose project directory"));
        if std::path::Path::new(&directory).is_dir() {
            dialog = dialog.set_directory(directory);
        }
        let paths = if single.unwrap_or(false) {
            dialog.blocking_pick_folder().map(|path| vec![path])
        } else {
            dialog.blocking_pick_folders()
        };
        paths
            .map(|paths| {
                paths
                    .into_iter()
                    .map(|path| {
                        path.into_path()
                            .map_err(|error| error.to_string())?
                            .into_os_string()
                            .into_string()
                            .map_err(|_| "目录名称无法转换为文本。".to_string())
                    })
                    .collect::<Result<Vec<_>, String>>()
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = tauri::Url::parse(&url).map_err(|_| "链接无效。")?;
    if !["http", "https"].contains(&parsed.scheme()) || parsed.host_str().is_none() {
        return Err("仅支持打开 HTTP 和 HTTPS 链接。".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn window_appearance(app: tauri::AppHandle, blur: bool) -> Result<(), String> {
    #[cfg(any(windows, target_os = "macos"))]
    use tauri::window::{Effect, EffectState, EffectsBuilder};
    let window = app.get_webview_window("main").ok_or("找不到应用窗口。")?;
    if blur {
        #[cfg(target_os = "macos")]
        let effect = Effect::Sidebar;
        #[cfg(windows)]
        let effect = Effect::Acrylic;
        #[cfg(not(any(windows, target_os = "macos")))]
        return Err("当前平台不支持背景模糊。".into());
        #[cfg(any(windows, target_os = "macos"))]
        window
            .set_effects(
                EffectsBuilder::new()
                    .effect(effect)
                    .state(EffectState::Active)
                    .build(),
            )
            .map_err(|e| e.to_string())?;
    } else {
        window.set_effects(None).map_err(|e| e.to_string())?;
    }
    Ok(())
}

const AUTOSTART_ARGUMENT: &str = "--autostart";

fn is_session_url(value: &str) -> bool {
    value.starts_with("ubench://") || value.starts_with("uterm://")
}

fn starts_in_background(arguments: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>) -> bool {
    let arguments: Vec<_> = arguments
        .into_iter()
        .map(|argument| argument.as_ref().to_owned())
        .collect();
    arguments
        .iter()
        .any(|argument| argument == AUTOSTART_ARGUMENT)
        && !arguments
            .iter()
            .any(|argument| is_session_url(&argument.to_string_lossy()))
}

fn main() {
    if utermd_local::ssh_askpass::requested() {
        if utermd_local::ssh_askpass::run().is_err() {
            std::process::exit(1);
        }
        return;
    }
    let mut arguments = std::env::args_os().skip(1);
    let mode = arguments.next();
    if mode.as_deref() == Some(std::ffi::OsStr::new("--local-task")) {
        let result = (|| {
            let directory = arguments
                .next()
                .or_else(|| std::env::var_os("UTERM_TASK_ROOT"))
                .ok_or_else(|| anyhow::anyhow!("JAVA_TASK_INVALID"))?;
            let id = arguments
                .next()
                .or_else(|| std::env::var_os("UTERM_TASK_ID"))
                .ok_or_else(|| anyhow::anyhow!("JAVA_TASK_INVALID"))?;
            utermd_local::tasks::run(std::path::Path::new(&directory), &id.to_string_lossy())
        })();
        std::process::exit(match result {
            Ok(code) => code,
            Err(error) => {
                eprintln!("{error:#}");
                1
            }
        });
    }
    if mode.as_deref() == Some(std::ffi::OsStr::new("--control")) {
        #[cfg(windows)]
        {
            #[link(name = "kernel32")]
            unsafe extern "system" {
                fn AttachConsole(pid: u32) -> i32;
            }
            unsafe {
                AttachConsole(u32::MAX);
            }
        }
        match control::cli(
            arguments
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect(),
        ) {
            Ok(value) => println!("{value}"),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
        return;
    }
    if mode.as_deref() == Some(std::ffi::OsStr::new("--agent-report")) {
        let result = utermd_local::daemon::report_from_environment(
            arguments
                .next()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
        );
        if let Err(error) = result {
            eprintln!("Agent report failed: {error:#}");
        }
        println!("{{}}");
        return;
    }
    if mode.as_deref() == Some(std::ffi::OsStr::new("--local-daemon")) {
        let result = arguments
            .next()
            .ok_or_else(|| "Missing daemon directory".to_string())
            .and_then(|directory| {
                utermd_local::daemon::serve(std::path::Path::new(&directory))
                    .map_err(|error| format!("{error:#}"))
            });
        if let Err(error) = result {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    let mut context = tauri::generate_context!();
    #[cfg(target_os = "windows")]
    {
        context.package_info_mut().name = "uBench".into();
        if let Some(window) = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
        {
            window.decorations = false;
        }
    }
    if starts_in_background(std::env::args_os().skip(1)) {
        for window in &mut context.config_mut().app.windows {
            if window.label == "main" {
                window.visible = false;
                window.focus = false;
            }
        }
    }
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, arguments, _| {
            if let Some(state) = app.try_state::<std::sync::Arc<control::Control>>() {
                for value in arguments.iter().filter(|value| is_session_url(value)) {
                    if let Err(error) = state.open_link(value) {
                        eprintln!("Session link: {error}");
                    }
                }
            }
            if !starts_in_background(arguments.iter().skip(1)) {
                if let Err(error) = show_main_window(app) {
                    eprintln!("Show desktop: {error}");
                }
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .manage(updates::Updates::default())
        .manage(taskbar::Taskbar::default())
        .setup(|app| {
            use tauri_plugin_deep_link::DeepLinkExt;
            global_agent_config::recover_at_startup(app.handle().clone());
            #[cfg(windows)]
            {
                let window = app.get_webview_window("main").ok_or("找不到应用窗口。")?;
                window.set_theme(Some(tauri::Theme::Dark))?;
                // Disable WebView2 menus in every frame, including sandboxed HTML previews.
                // 禁用所有框架中的 WebView2 菜单，包括沙盒 HTML 预览。
                window.with_webview(|webview| unsafe {
                    let result = webview
                        .controller()
                        .CoreWebView2()
                        .and_then(|webview| webview.Settings())
                        .and_then(|settings| settings.SetAreDefaultContextMenusEnabled(false));
                    if let Err(error) = result {
                        eprintln!("Disable browser context menus: {error}");
                    }
                })?;
            }
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            #[cfg(any(windows, target_os = "macos"))]
            taskbar::install(app)?;
            let state = control::Control::start(app.handle()).map_err(std::io::Error::other)?;
            app.manage(state.clone());
            #[cfg(any(windows, target_os = "linux"))]
            if !cfg!(debug_assertions) && app.config().identifier == "sh.uterm.desktop" {
                app.deep_link().register_all()?;
            }
            if let Some(urls) = app.deep_link().get_current()? {
                for url in urls {
                    if let Err(error) = state.open_link(url.as_str()) {
                        eprintln!("Session link: {error}");
                    }
                }
            }
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if let Err(error) = state.open_link(url.as_str()) {
                        eprintln!("Session link: {error}");
                    }
                }
            });
            Ok(())
        })
        .menu(files::menu)
        .on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            if let Some(action) = event.id().as_ref().strip_prefix("app-menu:") {
                if let Err(error) = show_main_window(app).and_then(|()| {
                    app.emit_to("main", "app-menu-action", action)
                        .map_err(|error| error.to_string())
                }) {
                    eprintln!("Application menu: {error}");
                }
            }
            if event.id().as_ref() == "editor-quit" {
                app.exit(0);
            }
            if event.id().as_ref() == "desktop-window-close" {
                if let Some(window) = app
                    .webview_windows()
                    .into_values()
                    .find(|w| w.is_focused().unwrap_or(false))
                    .or_else(|| app.get_webview_window("main"))
                {
                    if let Err(error) = window.close() {
                        eprintln!("Close window: {error}");
                    }
                }
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin({
            let builder = tauri_plugin_autostart::Builder::new()
                .app_name(if cfg!(debug_assertions) {
                    "uBench-dev"
                } else {
                    "uBench"
                })
                .args([AUTOSTART_ARGUMENT]);
            #[cfg(target_os = "macos")]
            let builder =
                builder.macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent);
            builder.build()
        })
        .manage(std::sync::Arc::new(sessions::Sessions::default()))
        .manage(api::Requests::default())
        .manage(files::EditorGuard::default())
        .manage(notes::NotesGuard::default())
        .manage(workbench::jobs::Jobs::default())
        .manage(global_agent_config::AgentConfigState::default())
        .manage(files::DroppedFiles::default())
        .manage(file_windows::FileWindows::default())
        .manage(directory_workspaces::ProjectJobs::default())
        .manage(project_search::ProjectSearch::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                window
                    .state::<file_windows::FileWindows>()
                    .focused(window.label());
            }
            if let tauri::WindowEvent::Destroyed = event {
                window
                    .state::<file_windows::FileWindows>()
                    .forget(window.label());
            }
            if window.label() == "main" {
                if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) =
                    event
                {
                    window.state::<files::DroppedFiles>().record(paths);
                }
            }
        })
        .manage(ssh::SshFiles::default())
        .manage(ssh_auth::SshAuth::default())
        .manage(ssh_tunnels::SshTunnels::default())
        .manage(redis::RedisState::default())
        .manage(database::DatabaseState::default())
        .manage(database_components::Components::default())
        .manage(java_components::Components::default())
        .manage(navigation::Navigation::default())
        .invoke_handler(file_windows::restrict(tauri::generate_handler![
            file_windows::file_window_move,
            file_windows::file_window_take,
            file_windows::file_window_finish,
            #[cfg(windows)]
            windows_system_menu,
            workbench::resources::workbench_resources,
            workbench::codex::workbench_codex_models,
            workbench::codex::workbench_agent_models,
            workbench::jobs::workbench_run,
            workbench::jobs::workbench_thread_run,
            workbench::jobs::workbench_thread_check,
            workbench::jobs::workbench_thread_provider_id,
            workbench::jobs::interaction::workbench_thread_control,
            workbench::data::workbench_threads_read,
            workbench::data::pages::workbench_thread_page,
            workbench::data::workbench_threads_save,
            workbench::jobs::workbench_cancel,
            workbench::data::workbench_read,
            workbench::data::workbench_save,
            workbench::data::workbench_export,
            api::api_send,
            api::api_cancel,
            api::api_select_file,
            api::api_openapi_yaml,
            sessions::project_run_summary,
            sessions::project_run_list,
            frontend::frontend_project,
            frontend::frontend_tools,
            python::python_tool,
            frontend::project_run_capabilities,
            frontend::frontend_start,
            frontend::frontend_check_launch,
            frontend::project_task_list,
            frontend::project_task_resources,
            services::service_probe,
            services::service_logs,
            services::service_export,
            services::service_source,
            python::python_configuration,
            python::python_save_configuration,
            python::python_detect_interpreters,
            python::python_project,
            python::python_select_path,
            python::python_start,
            python::python_check_launch,
            python::python_tasks,
            python::python_stop,
            java::java_configuration,
            java::java_detect_jdks,
            java::java_register_jdk,
            java::java_select_path,
            java::java_save_configuration,
            java::java_project,
            java::java_tasks,
            java::java_start,
            java::java_check_launch,
            java::java_stop,
            java_components::java_components,
            java_components::navigation_components,
            navigation::navigation_start,
            navigation::navigation_sync,
            navigation::navigation_query,
            navigation::navigation_source,
            navigation::navigation_stop,
            database_components::database_components,
            database::database_connect,
            database::database_request,
            database::database_disconnect,
            database::database_credential,
            database::database_guard,
            database::database_exit,
            database::database_export_sql,
            database::database_export_result,
            redis::redis_pick_ca,
            redis::redis_connect,
            redis::redis_reconnect,
            redis::redis_request,
            redis::redis_writable,
            redis::redis_disconnect,
            redis::redis_credential,
            redis::redis_guard,
            redis::redis_exit,
            autostart_configure,
            runtime_info,
            updates::update_status,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            select_project_directory,
            projects::directory_tools,
            projects::directory_open,
            window_appearance,
            taskbar::taskbar_sync,
            control::control_status,
            control::control_configure,
            control::control_poll,
            control::control_wait,
            control::control_reply,
            control::control_focus,
            control::control_install,
            sessions::control_session,
            sessions::local_session_list,
            sessions::ssh_session_list,
            ssh_auth::ssh_configure_auth,
            ssh_auth::ssh_forget_auth,
            ssh_auth::ssh_pick_identity,
            ssh::ssh_info,
            ssh::ssh_resolve,
            ssh_tunnels::ssh_tunnel_start,
            ssh_tunnels::ssh_tunnel_stop,
            ssh_tunnels::ssh_tunnel_list,
            ssh::ssh_files_open,
            ssh::ssh_files_disconnect,
            ssh::ssh_files_list,
            ssh::ssh_file_read,
            ssh::ssh_file_save,
            ssh::ssh_file_mutate,
            ssh::ssh_transfer,
            ssh::ssh_transfer_cancel,
            ssh::ssh_transfer_cancel_all,
            open_external,
            agent_install::install_agent,
            files::files_list,
            files::file_mutate,
            files::file_copy,
            directory_workspaces::directory_workspace_scan,
            directory_workspaces::directory_project_copy,
            directory_workspaces::directory_project_clone,
            directory_workspaces::directory_project_cancel,
            files::file_open_dropped,
            files::file_import_dropped,
            files::file_reveal,
            files::file_open_document,
            files::file_save_copy,
            files::file_read,
            files::file_save,
            files::files_search,
            project_search::project_search_start,
            project_search::project_search_cancel,
            project_search::project_search_preview,
            files::editor_guard,
            files::editor_exit,
            global_agent_config::agent_config_guard,
            global_agent_config::agent_config_list,
            global_agent_config::agent_config_read,
            global_agent_config::agent_config_history,
            global_agent_config::agent_config_review,
            global_agent_config::agent_config_mutate,
            notes::notes_guard,
            notes::notes_hide_window,
            notes::notes_list,
            notes::notebook_save,
            notes::notebook_remove,
            notes::note_read,
            notes::note_reveal,
            notes::note_create,
            notes::note_save,
            notes::note_update,
            notes::note_import,
            notes::note_export,
            hosting::hosting_runs,
            hosting::gitlab_repositories,
            hosting::gitlab_read,
            github::github_repositories,
            github::github_read,
            github::github_prepare_pr,
            github::github_create_pr,
            git::git_branch,
            git::git_branches,
            git::git_references,
            git::git_reference_action,
            git::rewrite::git_pick_preview,
            git::rewrite::git_pick_apply,
            git::rewrite::git_reset_preview,
            git::rewrite::git_reset_apply,
            git::rewrite::git_force_push_preview,
            git::rewrite::git_force_push_apply,
            git::git_working_comparison,
            git::git_remote_url,
            git::git_remote_branches,
            git::git_switch_remote_branch,
            git::git_branch_action,
            git::git_switch_branch,
            git::git_snapshot,
            git::conflict::git_conflicts,
            git::conflict::git_conflict_file,
            git::conflict::git_conflict_resolve,
            git::conflict::git_merge_finish,
            git::review::git_branch_review,
            git::review::git_review_commits,
            git::review::git_review_image,
            git::commit::git_stage_lines,
            git::commit::git_commit_selected,
            git::commit::git_sync_commit_index,
            git::git_file_status,
            git::git_rollback_preview,
            git::git_rollback_file,
            git::git_rollback_files,
            git::git_diff,
            git::source::git_source_line,
            git::git_history,
            git::history_query::git_history_query,
            git::history_query::git_history_cancel,
            git::blame::git_line_blame,
            git::git_files,
            git::selection::git_selection_files,
            git::selection::git_selection_diff,
            agents::agent_definitions,
            agents::save_agents,
            agents::agent_hooks,
            agents::agent_usage,
            sessions::start_session,
            sessions::session_action,
            sessions::close_session_process,
            sessions::project_directory,
            projects::project_worktrees,
            projects::create_worktree,
            projects::worktree_suggestion,
            projects::delete_worktree
        ]))
        .build(context);
    match result {
        Ok(app) => app.run(|handle, event| {
            match &event {
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Ready => dock_icon::refresh(),
                tauri::RunEvent::WindowEvent {
                    event: tauri::WindowEvent::CloseRequested { api, .. },
                    label,
                    ..
                } if label == "main" => {
                    api.prevent_close();
                    if handle
                        .state::<global_agent_config::AgentConfigState>()
                        .active()
                    {
                        let _ = handle.emit("agent-config-window-close-request", ());
                    } else if handle.state::<notes::NotesGuard>().active() {
                        if let Err(error) = handle.emit("notes-window-close-request", ()) {
                            eprintln!("Notes close request: {error}");
                        }
                    } else if let Some(window) = handle.get_webview_window("main") {
                        if let Err(error) = window.hide() {
                            eprintln!("Hide window: {error}");
                        }
                    }
                }
                tauri::RunEvent::ExitRequested { api, .. }
                    if handle.state::<ssh::SshFiles>().busy() =>
                {
                    api.prevent_exit();
                    if let Err(error) = show_main_window(handle) {
                        eprintln!("Show transfer guard: {error}");
                    }
                    if let Err(error) = handle.emit("ssh-transfer-exit-request", ()) {
                        eprintln!("Transfer exit request: {error}");
                    }
                }
                tauri::RunEvent::ExitRequested { api, .. }
                    if handle.state::<database::DatabaseState>().busy()
                        || handle.state::<database::DatabaseState>().dirty()
                        || handle
                            .state::<database_components::Components>()
                            .0
                            .load(std::sync::atomic::Ordering::SeqCst) =>
                {
                    api.prevent_exit();
                    let _ = show_main_window(handle);
                    let _ = handle.emit("database-close-request", ());
                }
                tauri::RunEvent::ExitRequested { api, .. }
                    if handle.state::<redis::RedisState>().busy() =>
                {
                    api.prevent_exit();
                    if let Err(error) = show_main_window(handle) {
                        eprintln!("Show Redis operation: {error}");
                    }
                    if let Err(error) = handle.emit("redis-operation-exit-request", ()) {
                        eprintln!("Redis operation exit request: {error}");
                    }
                }
                tauri::RunEvent::ExitRequested { api, .. }
                    if handle.state::<redis::RedisState>().dirty() =>
                {
                    api.prevent_exit();
                    if let Err(error) = show_main_window(handle) {
                        eprintln!("Show Redis guard: {error}");
                    }
                    if let Err(error) = handle.emit(
                        "redis-close-request",
                        handle.state::<redis::RedisState>().first_dirty(),
                    ) {
                        eprintln!("Redis close request: {error}");
                    }
                }
                tauri::RunEvent::ExitRequested { api, .. }
                    if handle
                        .state::<files::EditorGuard>()
                        .0
                        .load(std::sync::atomic::Ordering::SeqCst)
                        || handle.state::<notes::NotesGuard>().active()
                        || handle
                            .state::<global_agent_config::AgentConfigState>()
                            .active() =>
                {
                    api.prevent_exit();
                    let _ = show_main_window(handle);
                    if let Err(error) = handle.emit("editor-close-request", ()) {
                        eprintln!("Editor close request: {error}");
                    }
                }
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen {
                    has_visible_windows,
                    ..
                } if !has_visible_windows => {
                    if let Err(error) = show_main_window(handle) {
                        eprintln!("Show desktop: {error}");
                    }
                }
                _ => {}
            }
            if matches!(event, tauri::RunEvent::Exit) {
                handle.state::<workbench::jobs::Jobs>().shutdown();
                handle.state::<navigation::Navigation>().stop_all();
                handle.state::<ssh_tunnels::SshTunnels>().stop();
                handle.state::<redis::RedisState>().stop();
                handle.state::<database::DatabaseState>().stop();
                handle
                    .state::<std::sync::Arc<sessions::Sessions>>()
                    .detach();
            }
        }),
        Err(error) => {
            eprintln!("uBench could not start: {error}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod startup_tests {
    use super::starts_in_background;

    #[test]
    fn login_stays_hidden_but_manual_and_session_links_open() {
        assert!(starts_in_background(["--autostart"]));
        assert!(!starts_in_background([
            "--autostart",
            "ubench://session/test"
        ]));
        assert!(!starts_in_background(Vec::<String>::new()));
        assert!(!starts_in_background(["--other"]));
        assert!(!starts_in_background(["--autostart-extra"]));
        assert!(!starts_in_background([
            "--autostart",
            "uterm://session/test"
        ]));
        assert!(!starts_in_background([
            "uterm://session/test",
            "--autostart"
        ]));
    }
}
