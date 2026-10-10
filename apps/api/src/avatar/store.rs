//! Where picture bytes live: the `PictureStore` port and an in-memory adapter for tests. The R2
//! adapter lives in `worker_entry`. Which picture an account shows is kept with the account
//! (`AuthStore::set_avatar`).

use std::sync::Mutex;

use async_trait::async_trait;

use super::image::AvatarImage;
use crate::store::{AvatarId, StoreError, StoreResult};

/// Picture bytes by id. R2 in Workers, memory in tests.
#[async_trait]
pub trait PictureStore: Send + Sync {
    async fn put(&self, id: AvatarId, image: &AvatarImage) -> StoreResult<()>;
    /// The picture's bytes, or None when nothing is stored under the id.
    async fn get(&self, id: AvatarId) -> StoreResult<Option<Vec<u8>>>;
    /// Deleting a missing picture succeeds.
    async fn delete(&self, id: AvatarId) -> StoreResult<()>;
}

#[derive(Debug, Default)]
struct MemoryPictures {
    pictures: Vec<(AvatarId, Vec<u8>)>,
    unavailable: bool,
    failing_deletes: bool,
}

/// In-process picture storage with the same semantics as the R2 adapter, for tests.
#[derive(Debug, Default)]
pub struct MemoryPictureStore(Mutex<MemoryPictures>);

impl MemoryPictureStore {
    /// Makes every subsequent operation fail, to exercise storage outages.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.lock().unavailable = unavailable;
    }

    /// Makes deletes fail while other operations work, to leave an orphaned object.
    pub fn set_deletes_failing(&self, failing: bool) {
        self.lock().failing_deletes = failing;
    }

    pub fn len(&self) -> usize {
        self.lock().pictures.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryPictures> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn available(&self) -> StoreResult<std::sync::MutexGuard<'_, MemoryPictures>> {
        let state = self.lock();
        if state.unavailable {
            Err(StoreError)
        } else {
            Ok(state)
        }
    }
}

#[async_trait]
impl PictureStore for MemoryPictureStore {
    async fn put(&self, id: AvatarId, image: &AvatarImage) -> StoreResult<()> {
        let mut state = self.available()?;
        state.pictures.retain(|(stored, _)| *stored != id);
        state.pictures.push((id, image.bytes.clone()));
        Ok(())
    }

    async fn get(&self, id: AvatarId) -> StoreResult<Option<Vec<u8>>> {
        Ok(self
            .available()?
            .pictures
            .iter()
            .find(|(stored, _)| *stored == id)
            .map(|(_, bytes)| bytes.clone()))
    }

    async fn delete(&self, id: AvatarId) -> StoreResult<()> {
        let mut state = self.available()?;
        if state.failing_deletes {
            return Err(StoreError);
        }
        state.pictures.retain(|(stored, _)| *stored != id);
        Ok(())
    }
}
