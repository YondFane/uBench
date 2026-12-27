use std::collections::BTreeMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, MutexGuard,
};

// Each kind of search owns a registry. Cancelling one request cannot affect other windows.
// 每种搜索各自维护任务表，取消单次查询不会影响其他窗口。
pub(crate) struct Registry(Mutex<BTreeMap<String, Arc<AtomicBool>>>);

pub(crate) struct Task {
    owner: &'static Registry,
    id: String,
    cancelled: Arc<AtomicBool>,
}

impl Registry {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(BTreeMap::new()))
    }
    fn pending(&self) -> MutexGuard<'_, BTreeMap<String, Arc<AtomicBool>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub(crate) fn start(&'static self, id: String) -> Result<Task, String> {
        let mut active = self.pending();
        if id.len() != 36 || uuid::Uuid::parse_str(&id).is_err() || active.contains_key(&id) {
            return Err("无效的任务标识。".into());
        }
        let task = Task {
            owner: self,
            id,
            cancelled: Arc::default(),
        };
        active.insert(task.id.clone(), task.cancelled.clone());
        Ok(task)
    }
    pub(crate) fn cancel(&self, id: &str) {
        if let Some(task) = self.pending().get(id) {
            task.store(true, Ordering::Relaxed);
        }
    }
}
impl Task {
    pub(crate) fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}
impl Drop for Task {
    fn drop(&mut self) {
        self.owner.pending().remove(&self.id);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_is_scoped_to_one_pending_search() {
        static A: Registry = Registry::new();
        static B: Registry = Registry::new();
        let id = uuid::Uuid::new_v4().to_string();
        let a = A.start(id.clone()).unwrap();
        let b = A.start(uuid::Uuid::new_v4().to_string()).unwrap();
        let other = B.start(id.clone()).unwrap();
        assert!(A.start(id.clone()).is_err());
        A.cancel(&id);
        assert!(a.cancelled());
        assert!(!b.cancelled() && !other.cancelled());
        drop(a);
        A.cancel(&id);
        assert!(!A.start(id).unwrap().cancelled());
    }
}
