#[cfg(target_os = "macos")]
extern "C" {
    fn qa_send(phase: i32, x: f64, y: f64);
}
#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn SetCursorPos(x: i32, y: i32) -> i32;
    fn mouse_event(flags: u32, dx: u32, dy: u32, data: u32, extra: usize);
}

#[tauri::command]
fn qa_log(message: String) {
    use std::io::Write;
    let mut log = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(std::env::var_os("DIFF_QA_LOG").unwrap())
        .unwrap();
    writeln!(log, "{message}").unwrap();
}

#[tauri::command]
async fn qa_drag(
    window: tauri::WebviewWindow,
    x: f64,
    y: f64,
    dx: f64,
    dy: f64,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let _ = window;
    tauri::async_runtime::spawn_blocking(move || {
        let send = |phase: i32, f: f64| {
            let (px, py) = (x + f * dx, y + f * dy);
            #[cfg(target_os = "macos")]
            unsafe {
                qa_send(phase, px, py)
            };
            #[cfg(target_os = "windows")]
            unsafe {
                SetCursorPos(
                    origin.x + (px * scale).round() as i32,
                    origin.y + (py * scale).round() as i32,
                );
                if phase == 1 || phase == 3 {
                    mouse_event(if phase == 1 { 2 } else { 4 }, 0, 0, 0, 0);
                }
            };
            let _ = (phase, px, py);
        };
        use std::time::{Duration, Instant};
        send(0, 0.);
        std::thread::sleep(Duration::from_millis(100));
        send(1, 0.);
        std::thread::sleep(Duration::from_millis(160));
        let start = Instant::now();
        for n in 1..=60 {
            std::thread::sleep(Duration::from_millis(20 * n).saturating_sub(start.elapsed()));
            send(2, n as f64 / 60.);
        }
        std::thread::sleep(Duration::from_millis(100));
        send(3, 1.);
    })
    .await
    .map_err(|e| e.to_string())
}
