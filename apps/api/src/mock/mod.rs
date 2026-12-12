//! Mock providers for local development and tests.
//!
//! Each mock implements the same port as a real adapter (`MarketData`, `Assistant`), so routes,
//! validation, contracts and the web application run unchanged against it. Mocks are enabled
//! per provider by configuration and only when `DEXERA_ENVIRONMENT=local`.
//!
//! Mocks are deterministic: every value is a pure function of a seed and a time, so any isolate,
//! request or test computes the same history, live stream and evidence without coordination,
//! and history always agrees with what the stream showed. The market and assistant mocks store
//! nothing; the chat simulation (`chat`) stores what it plays, so people can answer it.

pub mod account;
pub mod assistant;
pub mod chat;
pub mod economic;
mod format;
pub mod market;
pub mod meetings;
pub mod models;
pub mod news;
pub mod positioning;
pub mod prices;
pub mod venue;

/// FNV-1a, to derive a stable seed from a name.
pub(crate) fn seed(name: &str) -> u64 {
    name.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// SplitMix64 finalizer: a well-mixed 64-bit hash of a seed and an index.
pub(crate) fn hash(seed: u64, index: i64) -> u64 {
    let mut value = seed ^ (index as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    value = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    value = (value ^ (value >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    value ^ (value >> 31)
}

/// A uniform value in [0, 1) for a seed and an index.
pub(crate) fn unit(seed: u64, index: i64) -> f64 {
    // The top 53 bits fill an f64 mantissa exactly.
    (hash(seed, index) >> 11) as f64 / (1u64 << 53) as f64
}

/// A uniform value in [-1, 1).
pub(crate) fn signed(seed: u64, index: i64) -> f64 {
    unit(seed, index) * 2.0 - 1.0
}

/// Smooth value noise in [-1, 1]: random values on integer lattice points, eased between.
pub(crate) fn value_noise(seed: u64, x: f64) -> f64 {
    let cell = x.floor();
    let fraction = x - cell;
    let index = cell as i64;
    let eased = fraction * fraction * (3.0 - 2.0 * fraction);
    let start = signed(seed, index);
    start + (signed(seed, index + 1) - start) * eased
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_is_deterministic_bounded_and_continuous() {
        let seed = seed("BTC-PERP");
        assert_eq!(hash(seed, 7), hash(seed, 7));
        assert_ne!(hash(seed, 7), hash(seed, 8));
        for step in 0..10_000 {
            let x = f64::from(step) * 0.013 - 50.0;
            let value = value_noise(seed, x);
            assert!((-1.0..=1.0).contains(&value));
            assert!((value - value_noise(seed, x + 1e-6)).abs() < 1e-4);
            assert!((0.0..1.0).contains(&unit(seed, i64::from(step))));
        }
    }
}
