use super::{background, project, Result};
use serde::Serialize;
use std::path::Path;
use tauri::Manager;

#[derive(Serialize)]
pub(crate) struct Resources {
    cpu: Option<[u64; 2]>,
    memory: Option<[u64; 2]>,
    disk: Option<[u64; 2]>,
}

fn used(total: u64, available: u64) -> Option<[u64; 2]> {
    if total == 0 {
        return None;
    }
    Some([total.checked_sub(available)?, total])
}

#[cfg(target_os = "linux")]
fn cpu_line(stat: &str) -> Option<[u64; 2]> {
    let mut parts = stat.lines().next()?.split_whitespace();
    if parts.next()? != "cpu" {
        return None;
    }
    // Guest time is already included in user and nice. I/O waits count as idle.
    // 客户机时间已计入用户时间与低优先级时间，等待 I/O 计为空闲。
    let fields = parts
        .take(8)
        .map(|n| n.parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    let total = fields.iter().try_fold(0u64, |sum, n| sum.checked_add(*n))?;
    used(
        total,
        fields
            .get(3)?
            .checked_add(fields.get(4).copied().unwrap_or(0))?,
    )
}

#[cfg(target_os = "linux")]
fn memory_lines(info: &str) -> Option<[u64; 2]> {
    let read = |key: &str| -> Option<u64> {
        info.lines()
            .find_map(|line| line.strip_prefix(key))?
            .split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()?
            .checked_mul(1024)
    };
    used(read("MemTotal:")?, read("MemAvailable:")?)
}

#[cfg(target_os = "linux")]
fn sample(root: &Path) -> Resources {
    Resources {
        cpu: std::fs::read_to_string("/proc/stat")
            .ok()
            .as_deref()
            .and_then(cpu_line),
        memory: std::fs::read_to_string("/proc/meminfo")
            .ok()
            .as_deref()
            .and_then(memory_lines),
        disk: disk(root),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn disk(root: &Path) -> Option<[u64; 2]> {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(root.as_os_str().as_bytes()).ok()?;
    let mut stats = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // The OS fills the entire structure only on success. Account for per-user availability.
    // 仅当系统调用成功时才读取填充后的结构，按当前用户可用空间计算。
    let stats = unsafe {
        if libc::statvfs(name.as_ptr(), stats.as_mut_ptr()) != 0 {
            return None;
        }
        stats.assume_init()
    };
    fn bytes(blocks: impl Into<u64>, size: impl Into<u64>) -> Option<u64> {
        blocks.into().checked_mul(size.into())
    }
    used(
        bytes(stats.f_blocks, stats.f_frsize)?,
        bytes(stats.f_bavail, stats.f_frsize)?,
    )
}

#[cfg(target_os = "macos")]
fn sample(root: &Path) -> Resources {
    use std::sync::OnceLock;
    static HOST: OnceLock<libc::mach_port_t> = OnceLock::new();
    // Reuse the task's host port. Mach output sizes count integers, not bytes.
    // 复用当前进程的主机端口，Mach 输出缓冲区长度以整数个数计量。
    let host = *HOST.get_or_init(|| unsafe { mach2::mach_init::mach_host_self() });
    let mut ticks = std::mem::MaybeUninit::<libc::host_cpu_load_info>::uninit();
    let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
    let cpu = unsafe {
        (libc::host_statistics(
            host,
            libc::HOST_CPU_LOAD_INFO,
            ticks.as_mut_ptr().cast(),
            &mut count,
        ) == 0
            && count == libc::HOST_CPU_LOAD_INFO_COUNT)
            .then(|| {
                let values = ticks.assume_init().cpu_ticks;
                used(
                    values.iter().map(|v| u64::from(*v)).sum(),
                    values[libc::CPU_STATE_IDLE as usize].into(),
                )
            })
            .flatten()
    };
    let mut pages = std::mem::MaybeUninit::<libc::vm_statistics64>::uninit();
    let mut count = libc::HOST_VM_INFO64_COUNT;
    let memory = unsafe {
        (libc::host_statistics64(
            host,
            libc::HOST_VM_INFO64,
            pages.as_mut_ptr().cast(),
            &mut count,
        ) == 0
            && count == libc::HOST_VM_INFO64_COUNT)
            .then(|| {
                let vm = pages.assume_init();
                let page = u64::try_from(libc::sysconf(libc::_SC_PAGESIZE)).ok()?;
                let count = u64::try_from(libc::sysconf(libc::_SC_PHYS_PAGES)).ok()?;
                let available = u64::from(vm.free_count) + u64::from(vm.inactive_count);
                used(count.checked_mul(page)?, available.checked_mul(page)?)
            })
            .flatten()
    };
    Resources {
        cpu,
        memory,
        disk: disk(root),
    }
}

#[cfg(windows)]
fn sample(root: &Path) -> Resources {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{
        Foundation::FILETIME,
        Storage::FileSystem::GetDiskFreeSpaceExW,
        System::{
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::GetSystemTimes,
        },
    };
    let ticks =
        |value: FILETIME| (u64::from(value.dwHighDateTime) << 32) | u64::from(value.dwLowDateTime);
    let (mut idle, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    // Windows includes idle time in kernel time. Only use values from successful calls.
    // Windows 的内核时间包含空闲时间，仅使用系统调用成功时返回的值。
    let cpu = (unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0)
        .then(|| used(ticks(kernel).checked_add(ticks(user))?, ticks(idle)))
        .flatten();
    let mut stats = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    let memory = (unsafe { GlobalMemoryStatusEx(&mut stats) } != 0)
        .then(|| used(stats.ullTotalPhys, stats.ullAvailPhys))
        .flatten();
    let path: Vec<u16> = root.as_os_str().encode_wide().chain(Some(0)).collect();
    let (mut free, mut total) = (0, 0);
    let disk = (unsafe {
        GetDiskFreeSpaceExW(path.as_ptr(), &mut free, &mut total, std::ptr::null_mut())
    } != 0)
        .then(|| used(total, free))
        .flatten();
    Resources { cpu, memory, disk }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn sample(_root: &Path) -> Resources {
    Resources {
        cpu: None,
        memory: None,
        disk: None,
    }
}

#[tauri::command]
pub(crate) async fn workbench_resources(
    app: tauri::AppHandle,
    directory: Option<String>,
) -> Result<Resources> {
    background(move || {
        let root = match directory {
            Some(directory) => project(&directory)?,
            None => app.path().home_dir().map_err(|e| e.to_string())?,
        };
        Ok(sample(&root))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_counters_cannot_be_reported_as_usage() {
        assert_eq!(used(0, 0), None);
        assert_eq!(used(10, 11), None);
        assert_eq!(used(10, 0), Some([10, 10]));
        let data = sample(std::env::temp_dir().as_path());
        for [value, total] in [data.cpu, data.memory, data.disk].into_iter().flatten() {
            assert!(total > 0 && value <= total);
        }
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn linux_counts_idle_and_available_only_once() {
        assert_eq!(
            cpu_line("cpu  1 2 3 4 5 6 7 8 9 10\ncpu0 9 2 1 3 4"),
            Some([27, 36])
        );
        assert_eq!(cpu_line("cpu0 1 2 3 4"), None);
        assert_eq!(
            memory_lines("MemTotal:  24 kB\nMemAvailable: 10 kB"),
            Some([14 * 1024, 24 * 1024])
        );
        assert_eq!(memory_lines("MemTotal: 24 kB\nMemFree: 22 kB"), None);
    }
}
