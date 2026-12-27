use super::{digest, failure, RemoteFs, RemoteRoot, SshFiles, SshTarget};
use anyhow::{anyhow, bail, Result};
use std::{collections::HashMap, sync::Arc};
type Opening = tokio::sync::OnceCell<Result<Arc<RemoteFs>, String>>;
#[derive(Default)]
pub(super) struct RootPool {
    ready: HashMap<String, Arc<RemoteFs>>,
    opening: HashMap<String, (String, std::sync::Weak<Opening>)>,
}
impl RootPool {
    pub(super) fn disconnect(&mut self, id: &str) {
        self.ready
            .retain(|_, remote| remote.root.connection.connection_id != id);
        self.opening.retain(|_, (connection, _)| connection != id);
    }

    #[cfg(test)]
    pub(super) fn pending(&self) -> usize {
        self.opening.len()
    }
    pub(super) fn reserve(&mut self, key: &str, id: &str) -> Result<Arc<Opening>> {
        self.opening.retain(|_, (_, slot)| slot.strong_count() != 0);
        if let Some(slot) = self.opening.get(key).and_then(|(_, s)| s.upgrade()) {
            return Ok(slot);
        }
        if self.ready.len() + self.opening.len() >= 16 {
            bail!("SSH_CONNECTION_LIMIT")
        }
        let slot = Arc::new(Opening::new());
        self.opening
            .insert(key.into(), (id.into(), Arc::downgrade(&slot)));
        Ok(slot)
    }
}

impl SshFiles {
    pub(super) async fn open_root(
        &self,
        key: String,
        connection_id: &str,
        connect: impl std::future::Future<Output = Result<Arc<RemoteFs>>>,
    ) -> Result<Arc<RemoteFs>> {
        let slot = {
            let mut roots = self.roots.lock().await;
            if let Some(remote) = roots.ready.get(&key) {
                remote.alive()?;
                return Ok(remote.clone());
            }
            roots.reserve(&key, connection_id)?
        };
        // Authentication is shared per target, outside the registry lock.
        // 同一目标共用认证过程，不占用连接表的锁。
        let result = slot
            .get_or_init(|| async move { connect.await.map_err(failure) })
            .await;
        let mut roots = self.roots.lock().await;
        let owns = roots
            .opening
            .get(&key)
            .is_some_and(|(_, s)| s.ptr_eq(&Arc::downgrade(&slot)));
        if owns {
            roots.opening.remove(&key);
        }
        let remote = result.as_ref().map_err(|error| anyhow!("{error}"))?;
        let actual = remote.root.key()?;
        if owns {
            roots.ready.insert(actual, remote.clone());
        } else if !roots
            .ready
            .get(&actual)
            .is_some_and(|r| Arc::ptr_eq(r, remote))
        {
            bail!("SSH_DISCONNECTED")
        }
        Ok(remote.clone())
    }
}

pub(super) async fn open_remote(
    app: &tauri::AppHandle,
    state: &SshFiles,
    connection: SshTarget,
    expected: Option<&RemoteRoot>,
) -> Result<Arc<RemoteFs>> {
    connection.validate()?;
    let id = connection.connection_id.clone();
    let key = if let Some(root) = expected {
        root.validate()?;
        RemoteRoot {
            connection: connection.clone(),
            ..root.clone()
        }
        .key()?
    } else {
        format!("new-{}", digest(&serde_json::to_vec(&connection)?))
    };
    state
        .open_root(key, &id, async move {
            let prepared = crate::ssh_auth::prepare(app, &connection).await?;
            RemoteFs::connect(connection, expected, prepared).await
        })
        .await
}

pub(super) async fn remote(
    app: &tauri::AppHandle,
    state: &SshFiles,
    root: &RemoteRoot,
) -> Result<Arc<RemoteFs>> {
    open_remote(app, state, root.connection.clone(), Some(root)).await
}
