use objc2::MainThreadMarker;
use objc2_app_kit::{NSWindow, NSWindowButton};
use objc2_quartz_core::CATransform3D;

pub(crate) fn enlarge_title_buttons(window: &tauri::Window) {
    let Some(_main_thread) = MainThreadMarker::new() else {
        return;
    };
    let Ok(handle) = window.ns_window() else {
        return;
    };
    // Tauri returns the live AppKit window, which we access only on the main thread.
    // Tauri 返回有效的 AppKit 窗口，这里只在主线程访问。
    let Some(window) = (unsafe { handle.cast::<NSWindow>().as_ref() }) else {
        return;
    };

    const SCALE: f64 = 1.3;
    let transform = CATransform3D::new_scale(SCALE, SCALE, 1.0);
    for kind in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(button) = window.standardWindowButton(kind) {
            let layer = button.layer().or_else(|| {
                button.setWantsLayer(true);
                button.layer()
            });
            if let Some(layer) = layer {
                // Scale around the layer's center while preserving AppKit's button frames.
                // 以图层中心为基准缩放，保留 AppKit 的按钮边框位置和大小。
                layer.setTransform(transform);
            }
        }
    }
}
