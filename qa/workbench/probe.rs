// Only the disposable QA build includes this probe.
// 仅隔离的测试副本包含此探针。
#[tauri::command]
fn qa_settings(window: tauri::WebviewWindow) -> String {
    let size = std::env::var("UBENCH_QA_SIZE").unwrap();
    let (width, height) = size.split_once('x').unwrap();
    window
        .set_size(tauri::LogicalSize::new(
            width.parse::<u32>().unwrap(),
            height.parse::<u32>().unwrap(),
        ))
        .unwrap();
    std::env::var("UBENCH_QA_INPUT").unwrap()
}

#[tauri::command]
async fn qa_event(message: String, screen: Option<String>) {
    use std::io::Write;
    let directory = std::path::PathBuf::from(std::env::var_os("UBENCH_QA_OUTPUT").unwrap());
    let mut out = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(directory.join("trace.jsonl"))
        .unwrap();
    writeln!(&mut out, "{message}").unwrap();
    if let Some(label) = screen {
        assert!(label
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-'));
        assert!(std::process::Command::new("import")
            .args(["-window", "root"])
            .arg(directory.join(format!("{label}.png")))
            .status()
            .unwrap()
            .success());
    }
}

#[tauri::command]
async fn qa_right_click(x: i32, y: i32) {
    tauri::async_runtime::spawn_blocking(move || {
        assert!(std::process::Command::new("xdotool")
            .args(["mousemove", &x.to_string(), &y.to_string(), "click", "3"])
            .status()
            .unwrap()
            .success());
    })
    .await
    .unwrap();
}

#[tauri::command]
async fn qa_resize(x: i32, y: i32, dx: i32, dy: i32) {
    tauri::async_runtime::spawn_blocking(move || {
        let mut drag = std::process::Command::new("xdotool");
        drag.args([
            "mousemove",
            &x.to_string(),
            &y.to_string(),
            "mousedown",
            "1",
        ]);
        for i in 1..=40 {
            drag.args([
                "sleep",
                "0.022",
                "mousemove",
                &(x + dx * i / 40).to_string(),
                &(y + dy * i / 40).to_string(),
            ]);
        }
        assert!(drag.args(["mouseup", "1"]).status().unwrap().success());
    })
    .await
    .unwrap();
}

#[tauri::command]
fn qa_finish(app: tauri::AppHandle) {
    use utermd_local::daemon::{Client, Operation, Reply};
    // Native sessions outlive their window. Close only the temporary host made by this run.
    // 原生会话在关闭窗口后继续运行，只清理本次测试创建的临时宿主。
    let expected = std::path::PathBuf::from(std::env::var_os("UBENCH_QA_OUTPUT").unwrap())
        .join("data/sh.ubench.qa.workbench/local-daemon-v1");
    if let Ok(dir) = crate::sessions::local_root(&app) {
        assert_eq!(dir, expected);
        if let Ok(client) = Client::connect(&dir) {
            if let Ok(Reply::HostStatus(status)) = client.request(Operation::HostStatus) {
                for session in status.sessions {
                    let _ = client.request(Operation::Close {
                        id: session.spec.id,
                        generation: session.generation,
                    });
                }
            }
            let _ = client.request(Operation::ShutdownIfIdle);
        }
    }
    app.exit(0)
}

#[tauri::command]
async fn qa_reader_windows(
    window: tauri::WebviewWindow,
    width: Option<u32>,
    send_back: Option<bool>,
) -> Result<Vec<(i32, i32, u32, u32)>, String> {
    use tauri::Manager;
    if let Some(width) = width {
        let height = window.inner_size().map_err(|e| e.to_string())?.height;
        window
            .set_size(tauri::PhysicalSize::new(width, height))
            .map_err(|e| e.to_string())?;
    }
    let readers = window
        .webview_windows()
        .into_values()
        .filter(|w| w.label().starts_with("reader-") && w.is_visible().unwrap_or(false))
        .collect::<Vec<_>>();
    if send_back.unwrap_or(false) {
        let reader = readers.first().ok_or("Missing reader")?;
        reader
            .eval("document.querySelector('.tw-return-file')?.click()")
            .map_err(|e| e.to_string())?;
    }
    readers
        .iter()
        .map(|reader| {
            let p = reader.outer_position().map_err(|e| e.to_string())?;
            let size = reader.outer_size().map_err(|e| e.to_string())?;
            Ok((p.x, p.y, size.width, size.height))
        })
        .collect()
}
