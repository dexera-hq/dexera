//! The days linked wallets were observed on, and what happened between them.

use std::collections::{BTreeMap, BTreeSet};

use super::{MAX_OBSERVATIONS, PortfolioError, models::PortfolioPeriod};
use crate::{
    clock::Timestamp,
    wallets::{
        ledger::{Interval, Ledger},
        units::Fixed,
    },
};

/// One day all the wallets were observed on, and what happened since the one before.
pub(super) struct Day {
    pub at: Timestamp,
    pub equity: Fixed,
    pub pnl: Fixed,
    pub since: Interval,
}

/// The days every wallet was observed on, oldest first. A day one of them lacks is left out, and
/// what happened on it belongs to the next.
pub(super) fn days(ledgers: &[&Ledger]) -> Result<Vec<Day>, PortfolioError> {
    // A wallet the venue never saw has nothing to add, and its days would only take days away.
    let mut active: Vec<&Ledger> = ledgers
        .iter()
        .copied()
        .filter(|ledger| !ledger.untouched())
        .collect();
    if active.is_empty() {
        active.extend(ledgers.first());
    }
    let observed = |ledger: &Ledger| -> BTreeSet<i64> {
        ledger
            .points
            .iter()
            .map(|(point, _)| point.at.day())
            .collect()
    };
    let Some(common) = active
        .iter()
        .map(|ledger| observed(ledger))
        .reduce(|a, b| a.intersection(&b).copied().collect())
    else {
        return Ok(Vec::new());
    };
    let mut days: BTreeMap<i64, Day> = BTreeMap::new();
    for ledger in active {
        let mut pending = Interval::default();
        for (index, (point, interval)) in ledger.points.iter().enumerate() {
            pending.add(interval)?;
            let today = point.at.day();
            let last_today = ledger
                .points
                .get(index + 1)
                .is_none_or(|(next, _)| next.at.day() != today);
            if !last_today || !common.contains(&today) {
                continue;
            }
            let day = days.entry(today).or_insert_with(|| Day {
                at: point.at,
                equity: Fixed::ZERO,
                pnl: Fixed::ZERO,
                since: Interval::default(),
            });
            day.at = day.at.max(point.at);
            day.equity = day.equity.plus(point.equity)?;
            day.pnl = day.pnl.plus(point.pnl)?;
            day.since.add(&std::mem::take(&mut pending))?;
        }
    }
    let mut days: Vec<Day> = days.into_values().collect();
    if days.len() > MAX_OBSERVATIONS {
        days.drain(..days.len() - MAX_OBSERVATIONS);
    }
    Ok(days)
}

/// Where the period starts among `days`: the last day at or before its length ago, or the first.
pub(super) fn opening(days: &[Day], period: PortfolioPeriod) -> usize {
    let length = match period {
        PortfolioPeriod::Week => 7,
        PortfolioPeriod::Month => 30,
        PortfolioPeriod::All => return 0,
    };
    let Some(end) = days.last() else { return 0 };
    let wanted = end.at.day() - length;
    days.iter()
        .rposition(|day| day.at.day() <= wanted)
        .unwrap_or(0)
}

/// Whether the ledger holds everything that happened after `start`. Days are grouped by wallet, so a
/// wallet's own opening may be a little before or after it.
pub(super) fn covers(ledger: &Ledger, start: Timestamp) -> bool {
    let own = ledger
        .points
        .iter()
        .rev()
        .find(|(point, _)| point.at.day() == start.day());
    ledger.untouched()
        || own.is_some_and(|(point, _)| {
            let from = point.at + Timestamp::RESOLUTION;
            ledger.settled() && ledger.streams().iter().all(|stream| stream.from <= from)
        })
}
