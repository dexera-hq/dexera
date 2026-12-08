//! Which job the market cron's minute runs. Cloudflare's free plan allows few cron triggers, so
//! the context sources take minutes of the per-minute trigger rather than triggers of their own:
//! six minutes an hour, each one source in an invocation of its own, so no run shares its CPU
//! with another. The market ingester keeps the other 54, about four times what it needs
//! (ADR 0011, ADR 0020).

use super::positioning::ReportFamily;

/// What one minute of the market cron runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarketSlot {
    /// The market data ingester.
    Market,
    /// One positioning report family.
    Positioning(ReportFamily),
    /// The next market's statistics.
    Statistics,
}

/// The minute's job, from the minute of the hour (0 to 59) the run was scheduled for.
pub const fn market_slot(minute: u32) -> MarketSlot {
    match minute {
        3 => MarketSlot::Positioning(ReportFamily::Financial),
        33 => MarketSlot::Positioning(ReportFamily::Commodities),
        13 | 23 | 43 | 53 => MarketSlot::Statistics,
        _ => MarketSlot::Market,
    }
}

/// How many of a day's minutes run `slot`.
pub fn runs_per_day(slot: MarketSlot) -> usize {
    24 * (0..60)
        .filter(|minute| market_slot(*minute) == slot)
        .count()
}

/// The minute of the hour of a scheduled time in Unix milliseconds.
pub fn minute_of(scheduled_ms: f64) -> u32 {
    let minutes = (scheduled_ms / 60_000.0).floor();
    (minutes.rem_euclid(60.0)) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_minute_has_one_job() {
        let market = runs_per_day(MarketSlot::Market);
        let financial = runs_per_day(MarketSlot::Positioning(ReportFamily::Financial));
        let commodities = runs_per_day(MarketSlot::Positioning(ReportFamily::Commodities));
        let statistics = runs_per_day(MarketSlot::Statistics);
        assert_eq!((financial, commodities, statistics), (24, 24, 96));
        assert_eq!(market + financial + commodities + statistics, 24 * 60);
        // Every tracked market is computed at least once a day.
        assert!(statistics >= super::super::lexicon::TRACKED.len());
        assert_eq!(
            minute_of((499_000.0 * 3_600.0 + 3.0 * 60.0) * 1_000.0 + 59_999.0),
            3
        );
    }
}
