//! Which job the market cron's minute runs. The context sources take minutes of the per-minute
//! trigger rather than triggers of their own (chosen on the free plan's few triggers, kept on
//! Workers Paid for one schedule to reason about, ADR 0022): fourteen minutes an hour, each one
//! source in an invocation of its own, so no run shares its CPU with another. The market ingester
//! keeps the other 46, about three times what it needs
//! (ADR 0011, ADR 0020).

use super::{meetings::CentralBank, positioning::ReportFamily};

/// What one minute of the market cron runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarketSlot {
    /// The market data ingester.
    Market,
    /// One positioning report family.
    Positioning(ReportFamily),
    /// The next market's statistics.
    Statistics,
    /// The next market's funding history.
    Funding,
    /// One central bank's meeting page, read about once a day.
    Meetings(CentralBank),
}

/// The minute's job, from the minute of the hour (0 to 59) the run was scheduled for.
pub const fn market_slot(minute: u32) -> MarketSlot {
    match minute {
        3 => MarketSlot::Positioning(ReportFamily::Financial),
        33 => MarketSlot::Positioning(ReportFamily::Commodities),
        13 | 23 | 43 | 53 => MarketSlot::Statistics,
        8 | 18 | 28 | 38 | 48 | 58 => MarketSlot::Funding,
        7 => MarketSlot::Meetings(CentralBank::Ecb),
        37 => MarketSlot::Meetings(CentralBank::Boj),
        _ => MarketSlot::Market,
    }
}

/// How many of a day's minutes run `slot`.
pub fn runs_per_day(slot: MarketSlot) -> usize {
    24 * (0..60)
        .filter(|minute| market_slot(*minute) == slot)
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::intelligence::{lexicon::TRACKED, meetings::page};

    #[test]
    fn every_minute_has_one_job() {
        let market = runs_per_day(MarketSlot::Market);
        let financial = runs_per_day(MarketSlot::Positioning(ReportFamily::Financial));
        let commodities = runs_per_day(MarketSlot::Positioning(ReportFamily::Commodities));
        let statistics = runs_per_day(MarketSlot::Statistics);
        let funding = runs_per_day(MarketSlot::Funding);
        let banks: usize = page::SOURCES
            .iter()
            .map(|source| runs_per_day(MarketSlot::Meetings(source.bank)))
            .sum();
        assert_eq!(
            (financial, commodities, statistics, funding, banks),
            (24, 24, 96, 144, 48)
        );
        assert_eq!(
            market + financial + commodities + statistics + funding + banks,
            24 * 60
        );
        // Every tracked market's statistics are computed at least once a day, and its funding
        // read about every 12 hours, well within its 36 hours of staleness.
        assert!(statistics >= TRACKED.len());
        assert!(
            funding * crate::intelligence::funding::STALE_AFTER.as_secs() as usize
                >= 2 * 24 * 3600 * TRACKED.len()
        );
    }
}
