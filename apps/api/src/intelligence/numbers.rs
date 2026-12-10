//! The arithmetic every context source shares: rounding to what the page shows, averages,
//! spreads and where a value ranks among others.

/// Two decimals, which is all the page shows; 0 for a value that is not finite.
pub fn round2(value: f64) -> f64 {
    if value.is_finite() {
        (value * 100.0).round() / 100.0
    } else {
        0.0
    }
}

/// The mean, or 0 without values.
pub fn mean(values: &[f64]) -> f64 {
    if values.is_empty() {
        0.0
    } else {
        values.iter().sum::<f64>() / values.len() as f64
    }
}

/// The median, or 0 without values.
pub fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let middle = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    } else {
        sorted[middle]
    }
}

/// Whether a standard deviation describes every value there is, or estimates a larger set from a
/// sample of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Spread {
    /// Every value: a market's own history, which a z-score places the latest in.
    Population,
    /// A sample: returns, from which realized volatility estimates the market's.
    Sample,
}

/// The standard deviation, or 0 when there are too few values to have one.
pub fn std_dev(values: &[f64], spread: Spread) -> f64 {
    let divisor = match spread {
        Spread::Population => values.len(),
        Spread::Sample => values.len().saturating_sub(1),
    };
    if divisor == 0 {
        return 0.0;
    }
    let average = mean(values);
    (values
        .iter()
        .map(|value| (value - average).powi(2))
        .sum::<f64>()
        / divisor as f64)
        .sqrt()
}

/// Share of `values` at or below `value`, 0 to 100; 0 without values.
pub fn percentile_rank<T: PartialOrd>(values: &[T], value: &T) -> u8 {
    if values.is_empty() {
        return 0;
    }
    let at_or_below = values.iter().filter(|other| *other <= value).count();
    u8::try_from(at_or_below * 100 / values.len()).unwrap_or(100)
}

/// The middle of a history: where a value that never moved sits, and where an empty one does.
pub const MID_PERCENTILE: u8 = 50;

/// Where `value` sits among `values`, 0 to 100, ties counted half: a value that never moves is in
/// the middle of its history, not at its top. `MID_PERCENTILE` without values.
pub fn mid_rank(values: &[f64], value: f64) -> u8 {
    if values.is_empty() {
        return MID_PERCENTILE;
    }
    let below = values.iter().filter(|other| **other < value).count();
    let equal = values.iter().filter(|other| **other == value).count();
    u8::try_from((below * 2 + equal) * 50 / values.len()).unwrap_or(100)
}

/// A count as the API reports it.
pub fn count(count: usize) -> u32 {
    u32::try_from(count).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spreads_and_ranks() {
        assert_eq!(round2(1.234_9), 1.23);
        assert_eq!(round2(f64::NAN), 0.0);
        assert_eq!(median(&[3.0, 1.0, 2.0, 4.0]), 2.5);
        assert_eq!(std_dev(&[1.0, 3.0], Spread::Population), 1.0);
        assert!((std_dev(&[1.0, 3.0], Spread::Sample) - 2f64.sqrt()).abs() < 1e-12);
        assert_eq!(std_dev(&[1.0], Spread::Sample), 0.0);
        assert_eq!(percentile_rank(&[1, 2, 3, 4], &2), 50);
        assert_eq!(percentile_rank::<i64>(&[], &2), 0);
    }
}
