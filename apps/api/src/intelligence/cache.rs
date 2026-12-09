//! What an isolate keeps of what it read, until a time: each context source reads its store at
//! most once per `CONTEXT_TTL` (an empty read is read again), and the outlook keeps what it
//! combined.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::clock::Timestamp;

/// One value, kept until a time.
pub struct Kept<T>(Mutex<Option<(Timestamp, T)>>);

impl<T> Default for Kept<T> {
    fn default() -> Self {
        Self(Mutex::new(None))
    }
}

impl<T: Clone> Kept<T> {
    fn entry(&self) -> MutexGuard<'_, Option<(Timestamp, T)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The value, while `now` is before the time it is kept until.
    pub fn fresh(&self, now: Timestamp) -> Option<T> {
        self.entry()
            .as_ref()
            .filter(|(until, _)| now < *until)
            .map(|(_, value)| value.clone())
    }

    /// Keeps `value` until `until`, in place of what was kept.
    pub fn keep(&self, value: T, until: Timestamp) {
        *self.entry() = Some((until, value));
    }
}

impl<T> Kept<Arc<[T]>> {
    /// The kept rows, or what `load` reads, kept for `ttl` from `now` when it is read. An empty
    /// read is not kept: before a source's first run there is nothing to keep, and its first rows
    /// show on the next request rather than a `ttl` later.
    pub async fn get_or_load<E>(
        &self,
        now: Timestamp,
        ttl: std::time::Duration,
        load: impl Future<Output = Result<Arc<[T]>, E>>,
    ) -> Result<Arc<[T]>, E> {
        if let Some(value) = self.fresh(now) {
            return Ok(value);
        }
        let value = load.await?;
        if !value.is_empty() {
            self.keep(Arc::clone(&value), now + ttl);
        }
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn a_value_is_kept_until_its_time() {
        let kept = Kept::default();
        let now = Timestamp::from_unix_ms(1_000);
        assert_eq!(kept.fresh(now), None);
        kept.keep(7, now + Duration::from_secs(1));
        assert_eq!(kept.fresh(now), Some(7));
        assert_eq!(kept.fresh(now + Duration::from_secs(1)), None);
    }

    #[tokio::test]
    async fn an_empty_read_is_read_again() {
        let kept: Kept<Arc<[u8]>> = Kept::default();
        let now = Timestamp::from_unix_ms(1_000);
        let ttl = Duration::from_secs(60);
        let read = |rows: &'static [u8]| async move { Ok::<_, ()>(Arc::from(rows)) };
        assert!(
            kept.get_or_load(now, ttl, read(&[]))
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            &*kept.get_or_load(now, ttl, read(&[1])).await.unwrap(),
            &[1]
        );
        assert_eq!(
            &*kept.get_or_load(now, ttl, read(&[2])).await.unwrap(),
            &[1]
        );
    }
}
