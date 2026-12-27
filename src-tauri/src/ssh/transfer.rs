use super::CHUNK;
use anyhow::{anyhow, bail, Result};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    },
};
#[derive(Clone, Default)]
pub(super) struct TransferCancel(Arc<AtomicU8>);
impl TransferCancel {
    const CANCELLED: u8 = 1;
    const COMMITTING: u8 = 2;
    pub(super) fn cancel(&self) -> bool {
        self.0
            .compare_exchange(0, Self::CANCELLED, Ordering::AcqRel, Ordering::Acquire)
            != Err(Self::COMMITTING)
    }
    fn begin_commit(&self) -> Result<()> {
        self.0
            .compare_exchange(0, Self::COMMITTING, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| ())
            .map_err(|_| anyhow!("SSH_TRANSFER_CANCELLED"))
    }
}
pub(super) fn cancelled(cancel: &TransferCancel) -> Result<()> {
    if cancel.0.load(Ordering::Acquire) == TransferCancel::CANCELLED {
        bail!("SSH_TRANSFER_CANCELLED");
    }
    Ok(())
}

pub(super) async fn local_version(
    path: PathBuf,
    cancel: &TransferCancel,
) -> Result<Option<String>> {
    let cancel = cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let metadata = match std::fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        if !metadata.is_file() || metadata.file_type().is_symlink() {
            bail!("SSH_REGULAR_FILE_REQUIRED");
        }
        let mut file = std::fs::File::open(path)?;
        let mut hash = Sha256::new();
        let mut bytes = vec![0; CHUNK];
        loop {
            cancelled(&cancel)?;
            let count = file.read(&mut bytes)?;
            if count == 0 {
                break;
            }
            hash.update(&bytes[..count]);
        }
        Ok(Some(format!("{:x}", hash.finalize())))
    })
    .await?
}
pub(super) async fn commit_download(
    temporary: tempfile::NamedTempFile,
    destination: PathBuf,
    old_local: Option<String>,
    cancel: &TransferCancel,
) -> Result<()> {
    let before = local_version(destination.clone(), cancel).await?;
    if before != old_local {
        bail!("SSH_TARGET_CHANGED");
    }
    let cancel = cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        cancel.begin_commit()?;
        if old_local.is_some() {
            temporary
                .persist(destination)
                .map_err(|error| error.error)?;
        } else {
            temporary
                .persist_noclobber(destination)
                .map_err(|error| error.error)?;
        }
        Ok::<_, anyhow::Error>(())
    })
    .await??;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_and_local_commit_are_mutually_exclusive() {
        let cancelled = TransferCancel::default();
        assert!(cancelled.cancel());
        assert!(cancelled.begin_commit().is_err());
        let finalising = TransferCancel::default();
        finalising.begin_commit().unwrap();
        assert!(!finalising.cancel());
    }

    #[tokio::test]
    async fn cancelled_replacement_keeps_existing_file_and_cleans_temporary() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("target");
        std::fs::write(&path, b"original").unwrap();
        let temp = tempfile::NamedTempFile::new_in(folder.path()).unwrap();
        let incoming = temp.path().to_owned();
        let flag = TransferCancel::default();
        let original = local_version(path.clone(), &flag).await.unwrap();
        flag.cancel();
        assert!(commit_download(temp, path.clone(), original, &flag)
            .await
            .unwrap_err()
            .to_string()
            .contains("SSH_TRANSFER_CANCELLED"));
        assert_eq!(std::fs::read(path).unwrap(), b"original");
        assert!(!incoming.exists());
    }
}
