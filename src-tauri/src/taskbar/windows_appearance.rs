use super::{icon, AggregateStatus, Taskbar, TRAY_ID};
use std::{ffi::CStr, mem::size_of_val, ptr};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_SUCCESS, WAIT_OBJECT_0},
    System::{
        Registry::{
            RegCloseKey, RegGetValueA, RegNotifyChangeKeyValue, RegOpenKeyExA, HKEY_CURRENT_USER,
            KEY_NOTIFY, REG_NOTIFY_CHANGE_LAST_SET, RRF_RT_REG_DWORD,
        },
        Threading::{CreateEventW, WaitForSingleObject, INFINITE},
    },
};

const PERSONALIZE: &CStr = c"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";
const SYSTEM_LIGHT: &CStr = c"SystemUsesLightTheme";

pub(super) fn light_theme() -> bool {
    // The taskbar follows the system theme even when the app uses a dark window frame.
    // 即使应用窗口使用深色边框，任务栏也跟随系统主题。
    let mut light = 0_u32;
    let mut size = size_of_val(&light) as u32;
    let result = unsafe {
        RegGetValueA(
            HKEY_CURRENT_USER,
            PERSONALIZE.as_ptr().cast(),
            SYSTEM_LIGHT.as_ptr().cast(),
            RRF_RT_REG_DWORD,
            ptr::null_mut(),
            (&mut light as *mut u32).cast(),
            &mut size,
        )
    };
    result == ERROR_SUCCESS && light != 0
}

pub(super) fn watch(app: AppHandle, mut previous_light: bool) {
    std::thread::spawn(move || {
        let mut key = ptr::null_mut();
        if unsafe {
            RegOpenKeyExA(
                HKEY_CURRENT_USER,
                PERSONALIZE.as_ptr().cast(),
                0,
                KEY_NOTIFY,
                &mut key,
            )
        } != ERROR_SUCCESS
        {
            return;
        }
        let event = unsafe { CreateEventW(ptr::null(), 0, 0, ptr::null()) };
        if event.is_null() {
            unsafe { RegCloseKey(key) };
            return;
        }
        loop {
            // Subscribe before reading so a change made during the read is picked up.
            // 先订阅再读取，避免错过读取期间的主题切换。
            if unsafe { RegNotifyChangeKeyValue(key, 0, REG_NOTIFY_CHANGE_LAST_SET, event, 1) }
                != ERROR_SUCCESS
            {
                break;
            }
            let light = light_theme();
            if previous_light != light {
                previous_light = light;
                let handle = app.clone();
                if app
                    .run_on_main_thread(move || refresh_icon(&handle))
                    .is_err()
                {
                    break;
                }
            }
            if unsafe { WaitForSingleObject(event, INFINITE) } != WAIT_OBJECT_0 {
                break;
            }
        }
        unsafe { RegCloseKey(key) };
        unsafe { CloseHandle(event) };
    });
}

fn refresh_icon(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let status = app
        .state::<Taskbar>()
        .snapshot
        .lock()
        .ok()
        .and_then(|snapshot| snapshot.as_ref().map(|value| value.status))
        .unwrap_or(AggregateStatus::Idle);
    if let Err(error) = tray.set_icon(Some(icon(status, light_theme()))) {
        eprintln!("Update tray appearance: {error}");
    }
}
