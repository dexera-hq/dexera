use web_time::{SystemTime, UNIX_EPOCH};

/// Wall-clock time in Unix milliseconds. Tests substitute a fixed clock.
pub trait Clock: Send + Sync {
    fn now_ms(&self) -> i64;
}

/// Reads `Date.now()` in Workers and the system clock natively.
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_ms(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| {
                i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
            })
    }
}
