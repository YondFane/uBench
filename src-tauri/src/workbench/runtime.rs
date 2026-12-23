use super::{background, id, jobs::Jobs, storage, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use utermd_local::BackgroundChild;

const UNKNOWN: &str = "无法确认上次执行已退出。请检查原窗口和后台进程后重试。";
const INVALID: &str = "原会话不可用，请取消恢复选项后新建会话。";

// Never accept a thread ID or a kill target from an editable project book.
// 项目记录可编辑，不能从中读取会话标识或待终止的进程号。
#[derive(Default, Serialize, Deserialize)]
struct Record {
    run: String,
    pid: Option<u32>,
    checkout: Option<PathBuf>,
    thread: Option<String>,
    turn: Option<String>,
    development: Option<String>,
}

fn path(folder: &Path, task: &str) -> Result<PathBuf> {
    Ok(folder.join("runs").join(format!("{}.json", id(task)?)))
}

fn read(file: &Path) -> Result<Record> {
    match file.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Record::default()),
        Ok(meta) if meta.is_file() && !crate::files::unsafe_copy_entry(&meta) => {
            let bytes = crate::files::read_bytes(file, 32768)?;
            serde_json::from_slice(&bytes).map_err(|_| UNKNOWN.to_owned())
        }
        _ => Err(UNKNOWN.into()),
    }
}

pub(crate) fn ensure_idle(folder: &Path, task: &str) -> Result<()> {
    if read(&path(folder, task)?)?
        .pid
        .is_some_and(BackgroundChild::possibly_running)
    {
        return Err(UNKNOWN.into());
    }
    Ok(())
}

pub(crate) struct Run {
    file: PathBuf,
    record: Record,
    _lock: fs::File,
}

fn valid_turn(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

impl Run {
    pub fn begin(folder: &Path, task: &str, key: &str) -> Result<Self> {
        let mut run = Self::acquire(folder, task)?;
        run.record.run = id(key)?.to_owned();
        Ok(run)
    }

    pub fn acquire(folder: &Path, task: &str) -> Result<Self> {
        let file = path(folder, task)?;
        fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(file.with_extension("lock"))
            .map_err(|e| e.to_string())?;
        lock.try_lock().map_err(|_| UNKNOWN.to_owned())?;
        let record = read(&file)?;
        if record.pid.is_some_and(BackgroundChild::possibly_running) {
            return Err(UNKNOWN.into());
        }
        Ok(Self {
            file,
            record,
            _lock: lock,
        })
    }

    pub fn developer(&mut self, cwd: &Path, resume: Option<&str>) -> Result<Option<String>> {
        let checkout = cwd.canonicalize().map_err(|e| e.to_string())?;
        if let Some(previous) = resume {
            if self.record.development.as_deref() != Some(previous) {
                return Err(INVALID.into());
            }
            let thread = self.record.thread.as_deref().ok_or(INVALID)?;
            if self.record.checkout.as_ref() != Some(&checkout) || id(thread).is_err() {
                return Err(INVALID.into());
            }
        } else {
            self.record.checkout = Some(checkout);
            self.record.thread = None;
        }
        self.record.turn = None;
        self.record.development = Some(self.record.run.clone());
        Ok(self.record.thread.clone())
    }

    // Bind only the acknowledged turn, never a provider ID from editable history.
    // 只绑定服务已确认的轮次，绝不采用可编辑历史中的原生标识。
    pub fn confirm(&mut self, thread: &str, turn: &str) -> Result<()> {
        if !self.resumable()
            || self.record.thread.as_deref() != Some(id(thread)?)
            || !valid_turn(turn)
        {
            return Err(INVALID.into());
        }
        self.record.turn = Some(turn.to_owned());
        self.save()
    }

    pub fn original(&self, key: &str, cwd: &Path) -> Option<(&str, &str)> {
        if !self.resumable()
            || key != self.record.run
            || self.record.checkout.as_deref() != Some(cwd)
        {
            return None;
        }
        let thread = id(self.record.thread.as_deref()?).ok()?;
        let turn = self.record.turn.as_deref()?;
        valid_turn(turn).then_some((thread, turn))
    }

    fn save(&self) -> Result<()> {
        let mut next = tempfile::NamedTempFile::new_in(self.file.parent().unwrap())
            .map_err(|e| e.to_string())?;
        let data = serde_json::to_vec(&self.record).map_err(|e| e.to_string())?;
        next.write_all(&data)
            .and_then(|_| next.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        next.persist(&self.file).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn started(&mut self, pid: u32) -> Result<()> {
        self.record.pid = Some(pid);
        self.save()
    }
    pub fn remember(&mut self, thread: &str) -> Result<()> {
        if self.record.checkout.is_some() && id(thread).is_ok() {
            self.record.thread = Some(thread.to_owned());
            self.save()?;
        }
        Ok(())
    }

    // An idle server has no active turn and is owned solely by the in-memory pool.
    // 空闲服务没有运行中的轮次，只由内存连接池持有。
    pub fn parked(&mut self) -> Result<()> {
        self.record.pid = None;
        self.save()
    }
    pub fn finished(&mut self) -> Result<()> {
        if let Some(pid) = self
            .record
            .pid
            .filter(|pid| BackgroundChild::possibly_running(*pid))
        {
            std::thread::sleep(std::time::Duration::from_millis(100));
            if BackgroundChild::possibly_running(pid) {
                return Err(UNKNOWN.into());
            }
        }
        self.record.pid = None;
        self.save()
    }

    pub fn resumable(&self) -> bool {
        self.record.thread.is_some() && self.record.development == Some(self.record.run.clone())
    }

    pub fn forget(self) {
        if let Err(error) = fs::remove_file(self.file) {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!("uBench: could not remove task session metadata: {error}");
            }
        }
    }
}

// Hold the run locks until the revision-checked book replacement succeeds.
// 在通过版本校验并替换项目记录前，一直保留执行锁。
pub(super) fn lock_removed(
    folder: &Path,
    jobs: &Jobs,
    previous: &str,
    next: &str,
) -> Result<Vec<Run>> {
    let keys = |data: &str| -> Result<std::collections::HashSet<String>> {
        let book: serde_json::Value = serde_json::from_str(data).map_err(|_| UNKNOWN)?;
        Ok(book
            .get("tasks")
            .unwrap_or(&book["threads"])
            .as_array()
            .ok_or(UNKNOWN)?
            .iter()
            .filter_map(|task| task["id"].as_str())
            .filter(|key| id(key).is_ok())
            .map(str::to_owned)
            .collect())
    };
    let mut records = Vec::new();
    for key in keys(previous)?.difference(&keys(next)?) {
        jobs.forget_thread(key);
        if jobs.lookup(key, None)?.is_some() {
            return Err(UNKNOWN.into());
        }
        if path(folder, key)?.try_exists().map_err(|_| UNKNOWN)? {
            records.push(Run::begin(folder, key, key)?);
        }
    }
    Ok(records)
}

#[derive(Serialize)]
pub(crate) struct Probe {
    state: &'static str,
    run: Option<String>,
    resumable: bool,
    development: Option<String>,
}

#[tauri::command]
pub(crate) async fn workbench_task_probe(
    app: tauri::AppHandle,
    state: tauri::State<'_, Jobs>,
    task: String,
    run: Option<String>,
) -> Result<Probe> {
    let jobs = state.inner().clone();
    background(move || {
        let record = read(&path(&storage(&app)?, &task)?)?;
        let resumable = record.thread.as_deref().is_some_and(|key| id(key).is_ok());
        if let Some((key, state)) = jobs.lookup(&task, run.as_deref())? {
            return Ok(Probe {
                state,
                run: Some(key),
                resumable,
                development: record.development,
            });
        }
        let unknown = record.pid.is_some_and(BackgroundChild::possibly_running);
        Ok(Probe {
            state: if unknown { "unknown" } else { "idle" },
            run: (!record.run.is_empty()).then_some(record.run),
            resumable,
            development: record.development,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn unique() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    #[test]
    fn a_restarted_app_never_adopts_or_kills_a_live_recorded_pid() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let task = unique();
        let mut first = Run::begin(folder, &task, &unique()).unwrap();
        assert!(Run::begin(folder, &task, &unique()).is_err());
        first.started(std::process::id()).unwrap();
        assert!(first.finished().is_err());
        drop(first);
        assert!(ensure_idle(folder, &task).is_err());
        assert!(Run::begin(folder, &task, &unique()).is_err());
    }

    #[test]
    fn removing_a_record_forgets_only_its_session_after_the_write_succeeds() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let task = unique();
        let other = unique();
        let jobs = Jobs::default();
        let old = serde_json::json!({"tasks":[{"id":task},{"id":other}]}).to_string();
        let next = serde_json::json!({"tasks":[{"id":other}]}).to_string();
        for key in [&task, &other] {
            Run::begin(folder, key, &unique())
                .unwrap()
                .finished()
                .unwrap();
        }
        let job = jobs.reserve(&unique(), Some(&task)).unwrap();
        assert!(lock_removed(folder, &jobs, &old, &next).is_err());
        drop(job);
        let pending = lock_removed(folder, &jobs, &old, &next).unwrap();
        assert!(Run::begin(folder, &task, &unique()).is_err());
        drop(pending);
        assert!(path(folder, &task).unwrap().exists());
        for record in lock_removed(folder, &jobs, &old, &next).unwrap() {
            record.forget();
        }
        assert!(!path(folder, &task).unwrap().exists());
        assert!(path(folder, &other).unwrap().exists());
    }

    #[test]
    fn recovery_binds_only_an_acknowledged_turn_to_its_run_and_checkout() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let (task, key, thread) = (unique(), unique(), unique());
        let mut record = Run::begin(&root, &task, &key).unwrap();
        record.developer(&root, None).unwrap();
        record.remember(&thread).unwrap();
        assert!(record.original(&key, &root).is_none());
        assert!(record.confirm(&unique(), "t").is_err());
        record.confirm(&thread, "t").unwrap();
        drop(record);
        let record = Run::acquire(&root, &task).unwrap();
        assert_eq!(record.original(&key, &root), Some((thread.as_str(), "t")));
        assert!(record.original(&unique(), &root).is_none());
        assert!(record.original(&key, &root.join("runs")).is_none());
        drop(record);
        let next = unique();
        let mut record = Run::begin(&root, &task, &next).unwrap();
        record.developer(&root, Some(&key)).unwrap();
        assert!(record.original(&next, &root).is_none());
    }

    #[test]
    fn resume_requires_a_recorded_thread_and_the_same_canonical_checkout() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let task = unique();
        let thread = unique();
        let first_id = unique();
        let mut first = Run::begin(folder, &task, &first_id).unwrap();
        assert!(first.developer(folder, Some(&first_id)).is_err());
        first.developer(folder, None).unwrap();
        first.remember("--last").unwrap();
        assert!(first.developer(folder, Some(&first_id)).is_err());
        first.remember(&thread).unwrap();
        first.finished().unwrap();
        drop(first);
        let mut next = Run::begin(folder, &task, &unique()).unwrap();
        assert!(next
            .developer(&folder.join("runs"), Some(&first_id))
            .is_err());
        assert_eq!(
            next.developer(folder, Some(&first_id)).unwrap(),
            Some(thread)
        );
        assert!(next.developer(folder, None).unwrap().is_none());
    }
}
