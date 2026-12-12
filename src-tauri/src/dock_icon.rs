use objc2::{AllocAnyThread, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSImage};
use objc2_foundation::NSData;

pub(crate) fn refresh() {
    let Some(main_thread) = MainThreadMarker::new() else {
        eprintln!("Cannot refresh the Dock icon off the main thread");
        return;
    };

    // Load the artwork directly because the Dock can retain the old icon after an in-place update.
    // 原位更新后程序坞可能保留旧图标，因此直接读取随应用打包的图标。
    let data = NSData::with_bytes(include_bytes!("../icons/ubench.icns"));
    let Some(icon) = NSImage::initWithData(NSImage::alloc(), &data).filter(|icon| icon.isValid())
    else {
        eprintln!("Cannot decode the bundled Dock icon");
        return;
    };
    let app = NSApplication::sharedApplication(main_thread);
    // SAFETY: AppKit receives a non-null NSImage on the main thread.
    // 安全性：在主线程向 AppKit 传递非空的 NSImage。
    unsafe { app.setApplicationIconImage(Some(&icon)) };
}
