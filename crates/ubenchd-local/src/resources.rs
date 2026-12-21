use crate::daemon::TaskSession;
use anyhow::Result;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Default)]
struct Counters {
    cpu_ms: u64,
    memory_bytes: u64,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    generation: String,
    members: Vec<u32>,
    cpu_ms: u64,
    memory_bytes: u64,
}

type Processes = HashMap<u32, (u32, Option<Counters>)>;

fn owner(mut pid: u32, processes: &Processes, roots: &HashSet<u32>) -> Option<u32> {
    for _ in 0..64 {
        if roots.contains(&pid) {
            return Some(pid);
        }
        let parent = processes.get(&pid)?.0;
        if parent == 0 || parent == pid {
            return None;
        }
        pid = parent;
    }
    None
}

// Keep process enumeration local. The desktop receives counters only for running task trees.
// 进程枚举只在本机进行，桌面界面只能获取运行中任务进程树的统计数据。
pub fn task_usage(tasks: &[TaskSession]) -> Result<HashMap<String, Usage>> {
    let roots: HashSet<_> = tasks
        .iter()
        .filter(|t| t.running)
        .filter_map(|t| t.process_id)
        .filter(|pid| *pid != 0)
        .collect();
    if roots.is_empty() {
        return Ok(HashMap::new());
    }
    let processes = snapshot(&roots)?;
    let mut grouped: HashMap<u32, Usage> = HashMap::new();
    for (&pid, &(_, info)) in &processes {
        let Some(values) = info else { continue };
        let Some(root) = owner(pid, &processes, &roots) else {
            continue;
        };
        let total = grouped.entry(root).or_default();
        total.members.push(pid);
        total.cpu_ms = total.cpu_ms.saturating_add(values.cpu_ms);
        total.memory_bytes = total.memory_bytes.saturating_add(values.memory_bytes);
    }
    Ok(tasks
        .iter()
        .filter(|t| t.running)
        .filter_map(|task| {
            let root = task.process_id?;
            let mut usage = grouped.remove(&root)?;
            if !usage.members.contains(&root) {
                return None;
            }
            usage.members.sort_unstable();
            usage.generation = task.generation.clone();
            Some((task.spec.id.clone(), usage))
        })
        .collect())
}

#[cfg(target_os = "linux")]
fn linux_stat(value: &str, ticks: u64, page: u64) -> Option<(u32, Option<Counters>)> {
    // A command name in /proc can itself contain spaces or parentheses.
    // /proc 的命令名本身可能含有空格或括号。
    let mut fields = value.rsplit_once(')')?.1.split_ascii_whitespace();
    let parent = fields.nth(1)?.parse().ok()?;
    let user: u64 = fields.nth(9)?.parse().ok()?;
    let kernel = fields.next()?.parse().ok()?;
    let pages: u64 = fields.nth(8)?.parse().ok()?;
    Some((
        parent,
        Some(Counters {
            cpu_ms: user
                .checked_add(kernel)?
                .checked_mul(1000)?
                .checked_div(ticks)?,
            memory_bytes: pages.checked_mul(page)?,
        }),
    ))
}

#[cfg(target_os = "linux")]
fn snapshot(_roots: &HashSet<u32>) -> Result<Processes> {
    let ticks = u64::try_from(unsafe { libc::sysconf(libc::_SC_CLK_TCK) })?;
    let page = u64::try_from(unsafe { libc::sysconf(libc::_SC_PAGESIZE) })?;
    let mut rows = HashMap::new();
    for entry in std::fs::read_dir("/proc")?.flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let Ok(bytes) = std::fs::read(entry.path().join("stat")) else {
            continue;
        };
        if let Some(info) = linux_stat(&String::from_utf8_lossy(&bytes), ticks, page) {
            rows.insert(pid, info);
        }
    }
    Ok(rows)
}

#[cfg(any(test, all(unix, not(target_os = "linux"))))]
fn parse_time(value: &str) -> Option<u64> {
    let (days, clock) = if let Some((d, t)) = value.split_once('-') {
        (d.parse::<u64>().ok()?, t)
    } else {
        (0, value)
    };
    let (hms, fraction) = clock.split_once('.').unwrap_or((clock, ""));
    let mut segments = hms.rsplit(':');
    let seconds = segments.next()?.parse::<u64>().ok()?;
    let minutes = segments.next()?.parse::<u64>().ok()?;
    let hours = segments.next().unwrap_or("0").parse::<u64>().ok()?;
    if segments.next().is_some() || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ms = format!("{fraction}000")[..3].parse().ok()?;
    days.checked_mul(24)?
        .checked_add(hours)?
        .checked_mul(60)?
        .checked_add(minutes)?
        .checked_mul(60)?
        .checked_add(seconds)?
        .checked_mul(1000)?
        .checked_add(ms)
}

#[cfg(all(unix, not(target_os = "linux")))]
fn snapshot(_roots: &HashSet<u32>) -> Result<Processes> {
    let output = std::process::Command::new("/bin/ps")
        .env("LC_ALL", "C")
        .args(["-axo", "pid=,ppid=,time=,rss="])
        .output()?;
    if !output.status.success() {
        anyhow::bail!("Could not read process counters");
    }
    let mut rows = HashMap::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let parse = || {
            let mut f = line.split_ascii_whitespace();
            let pid = f.next()?.parse::<u32>().ok()?;
            let parent = f.next()?.parse::<u32>().ok()?;
            let cpu_ms = parse_time(f.next()?)?;
            let memory_bytes = f.next()?.parse::<u64>().ok()?.checked_mul(1024)?;
            Some((
                pid,
                (
                    parent,
                    Some(Counters {
                        cpu_ms,
                        memory_bytes,
                    }),
                ),
            ))
        };
        if let Some((key, value)) = parse() {
            rows.insert(key, value);
        }
    }
    Ok(rows)
}

#[cfg(windows)]
fn windows_counters(pid: u32) -> Option<Counters> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::FILETIME,
        System::{
            ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ},
        },
    };
    let raw = unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid) };
    if raw.is_null() {
        return None;
    }
    let _handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut memory = PROCESS_MEMORY_COUNTERS::default();
    let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    memory.cb = size;
    let mut created = FILETIME::default();
    let mut exited = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    if unsafe { K32GetProcessMemoryInfo(raw, &mut memory, size) } == 0
        || unsafe { GetProcessTimes(raw, &mut created, &mut exited, &mut kernel, &mut user) } == 0
    {
        return None;
    }
    let ticks = |v: FILETIME| u64::from(v.dwHighDateTime) << 32 | u64::from(v.dwLowDateTime);
    Some(Counters {
        cpu_ms: ticks(user).saturating_add(ticks(kernel)) / 10_000,
        memory_bytes: memory.WorkingSetSize as u64,
    })
}

#[cfg(windows)]
fn snapshot(roots: &HashSet<u32>) -> Result<Processes> {
    let mut rows: Processes = crate::process::process_snapshot()?
        .into_iter()
        .map(|(pid, entry)| (pid, (entry.parent, None)))
        .collect();
    let tasks: Vec<_> = rows
        .keys()
        .copied()
        .filter(|pid| owner(*pid, &rows, roots).is_some())
        .collect();
    for pid in tasks {
        if let Some(entry) = rows.get_mut(&pid) {
            entry.1 = windows_counters(pid);
        }
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parent_walk_counts_descendants_once_and_rejects_cycles() {
        let rows = HashMap::from([
            (3, (1, None)),
            (4, (3, None)),
            (5, (4, None)),
            (6, (5, None)),
            (7, (8, None)),
            (8, (7, None)),
        ]);
        let roots = HashSet::from([3, 5]);
        assert_eq!(owner(4, &rows, &roots), Some(3));
        assert_eq!(owner(6, &rows, &roots), Some(5));
        assert_eq!(owner(7, &rows, &roots), None);
        assert_eq!(owner(1, &rows, &roots), None);
    }
    #[test]
    fn parses_bsd_task_cpu_times_without_rounding() {
        assert_eq!(parse_time("0:01.03"), Some(1030));
        assert_eq!(parse_time("1:02:03"), Some(3_723_000));
        assert_eq!(parse_time("2-00:00:01.1"), Some(172_801_100));
        assert_eq!(parse_time("bogus"), None);
    }
    #[test]
    fn can_read_own_working_set() {
        let pid = std::process::id();
        let rows = snapshot(&HashSet::from([pid])).unwrap();
        assert!(rows[&pid].1.unwrap().memory_bytes > 0);
    }
    #[cfg(target_os = "linux")]
    #[test]
    fn proc_command_may_have_embedded_parentheses() {
        let row = "30 (qa ) ( node) S 20 0 0 0 0 0 0 0 0 0 321 2 0 0 0 0 0 0 0 0 9 0 0";
        let (parent, counters) = linux_stat(row, 100, 4096).unwrap();
        let c = counters.unwrap();
        assert_eq!((parent, c.cpu_ms, c.memory_bytes), (20, 3230, 36864));
        assert!(linux_stat(row, 0, 4096).is_none());
    }
}
