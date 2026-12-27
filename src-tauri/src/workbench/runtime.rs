use super::{id, jobs::Jobs, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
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

#[derive(Serialize, Deserialize)]
struct Binding {
    checkout: PathBuf,
    thread: String,
    turn: String,
}

type Checks = BTreeMap<String, Binding>;

fn path(folder: &Path, conversation: &str) -> Result<PathBuf> {
    Ok(folder
        .join("runs")
        .join(format!("{}.json", id(conversation)?)))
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

pub(super) struct ExclusiveLock(fs::File);

impl ExclusiveLock {
    pub(super) fn acquire(path: &Path, busy: &str) -> Result<Self> {
        let file = fs::File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)
            .map_err(|e| e.to_string())?;
        file.try_lock().map_err(|_| busy.to_owned())?;
        Ok(Self(file))
    }
}

impl Drop for ExclusiveLock {
    fn drop(&mut self) {
        // A concurrent child launch can briefly hold a duplicate descriptor after we close ours.
        // 并发启动子进程时，即使本进程已关闭文件，子进程仍可能短暂持有同一文件描述符的副本。
        let _ = self.0.unlock();
    }
}

pub(crate) struct Run {
    file: PathBuf,
    record: Record,
    _lock: ExclusiveLock,
    previous: Option<String>,
}

fn valid_turn(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

impl Run {
    pub fn begin(folder: &Path, conversation: &str, key: &str) -> Result<Self> {
        let mut run = Self::acquire(folder, conversation)?;
        if run.resumable() && run.record.run != key && run.record.turn.is_some() {
            run.previous = Some(run.record.run.clone());
        }
        run.record.run = id(key)?.to_owned();
        Ok(run)
    }

    pub fn acquire(folder: &Path, conversation: &str) -> Result<Self> {
        let file = path(folder, conversation)?;
        fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
        let lock = ExclusiveLock::acquire(&file.with_extension("lock"), UNKNOWN)?;
        let record = read(&file)?;
        if record.pid.is_some_and(BackgroundChild::possibly_running) {
            return Err(UNKNOWN.into());
        }
        Ok(Self {
            file,
            record,
            _lock: lock,
            previous: None,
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
            // A disconnected turn can be checked after the next request starts a new native thread.
            // 断线后发起的新请求会建立新的原生会话，旧轮次仍需保留只读核对依据。
            if let Some(previous) = self.previous.as_deref() {
                let mut checks = self.checks()?;
                checks.insert(
                    id(previous)?.to_owned(),
                    Binding {
                        checkout: self.record.checkout.clone().ok_or(INVALID)?,
                        thread: self.record.thread.clone().ok_or(INVALID)?,
                        turn: self.record.turn.clone().ok_or(INVALID)?,
                    },
                );
                self.persist(&self.file.with_extension("checks"), &checks)?;
            }
            self.record.checkout = Some(checkout);
            self.record.thread = None;
        }
        self.previous = None;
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

    fn checks(&self) -> Result<Checks> {
        let path = self.file.with_extension("checks");
        match path.symlink_metadata() {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Checks::new()),
            Ok(meta) if meta.is_file() && !crate::files::unsafe_copy_entry(&meta) => {
                let bytes = crate::files::read_bytes(&path, 12 * 1024 * 1024)?;
                serde_json::from_slice(&bytes).map_err(|_| UNKNOWN.to_owned())
            }
            _ => Err(UNKNOWN.into()),
        }
    }

    // Archived bindings are for read-only recovery. Resume and terminal copies require the current run.
    // 历史映射只用于只读核对，续聊和终端副本仍必须匹配当前轮次。
    pub fn for_check(&self, key: &str, cwd: &Path) -> Result<Option<(String, String)>> {
        if let Some((native, turn)) = self.original(id(key)?, cwd) {
            return Ok(Some((native.to_owned(), turn.to_owned())));
        }
        if self.record.run == key {
            return Ok(None);
        }
        Ok(self.checks()?.remove(key).and_then(|binding| {
            (binding.checkout == cwd && id(&binding.thread).is_ok() && valid_turn(&binding.turn))
                .then_some((binding.thread, binding.turn))
        }))
    }

    fn save(&self) -> Result<()> {
        self.persist(&self.file, &self.record)
    }

    fn persist(&self, target: &Path, value: &impl Serialize) -> Result<()> {
        let mut next = tempfile::NamedTempFile::new_in(self.file.parent().unwrap())
            .map_err(|e| e.to_string())?;
        let data = serde_json::to_vec(value).map_err(|e| e.to_string())?;
        next.write_all(&data)
            .and_then(|_| next.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        next.persist(target).map_err(|e| e.to_string())?;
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
        for path in [self.file.with_extension("checks"), self.file] {
            if let Err(error) = fs::remove_file(path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    eprintln!("uBench: could not remove conversation metadata: {error}");
                }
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
        Ok(book["threads"]
            .as_array()
            .ok_or(UNKNOWN)?
            .iter()
            .filter_map(|conversation| conversation["id"].as_str())
            .filter(|key| id(key).is_ok())
            .map(str::to_owned)
            .collect())
    };
    let mut records = Vec::new();
    for key in keys(previous)?.difference(&keys(next)?) {
        jobs.forget_thread(key);
        if jobs.running_thread(key)? {
            return Err(UNKNOWN.into());
        }
        if path(folder, key)?.try_exists().map_err(|_| UNKNOWN)? {
            records.push(Run::begin(folder, key, key)?);
        }
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn unique() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    #[cfg(unix)]
    #[test]
    fn a_duplicate_descriptor_cannot_delay_or_release_the_next_lock() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("session.lock");
        let first = ExclusiveLock::acquire(&path, UNKNOWN).unwrap();
        let duplicate = first.0.try_clone().unwrap();
        assert!(ExclusiveLock::acquire(&path, UNKNOWN).is_err());
        drop(first);
        let next = ExclusiveLock::acquire(&path, UNKNOWN).unwrap();
        drop(duplicate);
        assert!(ExclusiveLock::acquire(&path, UNKNOWN).is_err());
        drop(next);
        assert!(ExclusiveLock::acquire(&path, UNKNOWN).is_ok());
    }

    #[test]
    fn a_restarted_app_never_adopts_or_kills_a_live_recorded_pid() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let conversation = unique();
        let mut first = Run::begin(folder, &conversation, &unique()).unwrap();
        assert!(Run::begin(folder, &conversation, &unique()).is_err());
        first.started(std::process::id()).unwrap();
        assert!(first.finished().is_err());
        drop(first);
        assert!(Run::begin(folder, &conversation, &unique()).is_err());
    }

    #[test]
    fn removing_a_record_forgets_only_its_session_after_the_write_succeeds() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let conversation = unique();
        let other = unique();
        let jobs = Jobs::default();
        let old = serde_json::json!({"threads":[{"id":conversation},{"id":other}]}).to_string();
        let next = serde_json::json!({"threads":[{"id":other}]}).to_string();
        for key in [&conversation, &other] {
            Run::begin(folder, key, &unique())
                .unwrap()
                .finished()
                .unwrap();
        }
        let job = jobs.reserve(&unique(), Some(&conversation)).unwrap();
        assert!(lock_removed(folder, &jobs, &old, &next).is_err());
        drop(job);
        let pending = lock_removed(folder, &jobs, &old, &next).unwrap();
        assert!(Run::begin(folder, &conversation, &unique()).is_err());
        drop(pending);
        assert!(path(folder, &conversation).unwrap().exists());
        for record in lock_removed(folder, &jobs, &old, &next).unwrap() {
            record.forget();
        }
        assert!(!path(folder, &conversation).unwrap().exists());
        assert!(path(folder, &other).unwrap().exists());
    }

    #[test]
    fn recovery_binds_only_an_acknowledged_turn_to_its_run_and_checkout() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let (conversation, key, thread) = (unique(), unique(), unique());
        let mut record = Run::begin(&root, &conversation, &key).unwrap();
        record.developer(&root, None).unwrap();
        record.remember(&thread).unwrap();
        assert!(record.original(&key, &root).is_none());
        assert!(record.confirm(&unique(), "t").is_err());
        record.confirm(&thread, "t").unwrap();
        drop(record);
        let record = Run::acquire(&root, &conversation).unwrap();
        assert_eq!(record.original(&key, &root), Some((thread.as_str(), "t")));
        assert!(record.original(&unique(), &root).is_none());
        assert!(record.original(&key, &root.join("runs")).is_none());
        drop(record);
        let next = unique();
        let mut record = Run::begin(&root, &conversation, &next).unwrap();
        record.developer(&root, Some(&key)).unwrap();
        assert!(record.original(&next, &root).is_none());
    }

    #[test]
    fn checks_can_recover_an_older_acknowledgement_without_rebinding_the_current_thread() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let conversation = unique();
        let keys = [unique(), unique(), unique()];
        let native = [unique(), unique(), unique()];
        for (n, key) in keys.iter().enumerate() {
            let mut run = Run::begin(&root, &conversation, key).unwrap();
            run.developer(&root, None).unwrap();
            run.remember(&native[n]).unwrap();
            run.confirm(&native[n], &format!("turn-{n}")).unwrap();
            run.finished().unwrap();
        }
        let current = Run::acquire(&root, &conversation).unwrap();
        for (n, key) in keys.iter().enumerate() {
            assert_eq!(
                current.for_check(key, &root).unwrap(),
                Some((native[n].clone(), format!("turn-{n}")))
            );
            assert!(current
                .for_check(key, &root.join("runs"))
                .unwrap()
                .is_none());
        }
        assert!(current.original(&keys[0], &root).is_none());
        assert!(current.for_check(&unique(), &root).unwrap().is_none());
        assert!(current.for_check("--last", &root).is_err());
        let other = Run::acquire(&root, &unique()).unwrap();
        assert!(other.for_check(&keys[0], &root).unwrap().is_none());
        assert_eq!(
            current.original(&keys[2], &root),
            Some((native[2].as_str(), "turn-2"))
        );
        current.forget();
        let fresh = Run::acquire(&root, &conversation).unwrap();
        assert!(fresh.for_check(&keys[0], &root).unwrap().is_none());
    }

    #[test]
    fn resume_requires_a_recorded_thread_and_the_same_canonical_checkout() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path();
        let conversation = unique();
        let thread = unique();
        let first_id = unique();
        let mut first = Run::begin(folder, &conversation, &first_id).unwrap();
        assert!(first.developer(folder, Some(&first_id)).is_err());
        first.developer(folder, None).unwrap();
        first.remember("--last").unwrap();
        assert!(first.developer(folder, Some(&first_id)).is_err());
        first.remember(&thread).unwrap();
        first.finished().unwrap();
        drop(first);
        let mut next = Run::begin(folder, &conversation, &unique()).unwrap();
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
