//! The bridge from the period's opening equity to its closing one.

use super::{
    PortfolioError,
    amount::{PortfolioAmount as Amount, cents},
    days::Day,
    models::{
        PortfolioContribution, PortfolioContributionKind as C, PortfolioMovement,
        PortfolioMovementKind as M,
    },
};
use crate::wallets::{
    ledger::{Interval, Sums},
    units::{Fixed, Unreadable},
};

/// Markets one movement lists; the rest share a line.
pub(super) const MAX_ENTRIES: usize = 100;

/// What one market adds to a movement, in the sign it moved equity.
type Part = fn(&Sums) -> Result<Fixed, Unreadable>;

/// The movements the markets add up to, in the order they are drawn.
const PARTS: [(M, Part); 4] = [
    (M::Gains, |sums| Ok(sums.gains)),
    (M::Losses, |sums| Ok(sums.losses)),
    (M::Funding, |sums| Ok(sums.funding)),
    (M::Fees, |sums| sums.fees.negated()),
];

/// One line that stands for a whole movement.
fn single(kind: C, value: Amount) -> Vec<PortfolioContribution> {
    vec![PortfolioContribution {
        id: kind.as_str().to_owned(),
        kind,
        value,
    }]
}

struct Bridge {
    level: Amount,
    steps: Vec<PortfolioMovement>,
}

impl Bridge {
    fn step(&mut self, kind: M, entries: Vec<PortfolioContribution>) -> Result<(), PortfolioError> {
        let value = Amount::sum(entries.iter().map(|entry| entry.value))?;
        let from = self.level;
        self.level = from.checked_add(value)?;
        self.steps.push(PortfolioMovement {
            kind,
            value,
            from,
            to: self.level,
            entries,
        });
        Ok(())
    }

    /// A balance, which the bridge stands on rather than crosses.
    fn total(&mut self, kind: M, value: Amount) {
        self.level = value;
        self.steps.push(PortfolioMovement {
            kind,
            value,
            from: Amount::ZERO,
            to: value,
            entries: single(C::Account, value),
        });
    }
}

/// `transfers` and the markets' movements are absent where not all of them are known; the rest of
/// the venue's change is open P&L, spot prices, vaults and anything not read.
pub(super) fn movements(
    during: &[Day],
    start: Amount,
    end: Amount,
    transfers: Option<Amount>,
    whole: bool,
) -> Result<Vec<PortfolioMovement>, PortfolioError> {
    let mut bridge = Bridge {
        level: Amount::ZERO,
        steps: Vec::new(),
    };
    bridge.total(M::Start, start);
    if let Some(value) = transfers {
        bridge.step(M::Transfers, single(C::Transfers, value))?;
    }
    if whole {
        let mut all = Interval::default();
        for day in during {
            all.add_within(&day.since, MAX_ENTRIES)?;
        }
        for (kind, part) in PARTS {
            let mut entries = Vec::new();
            for (market, sums) in &all.markets {
                let value = cents(part(sums)?)?;
                if value != Amount::ZERO {
                    entries.push(PortfolioContribution {
                        id: market.to_string(),
                        kind: C::Market,
                        value,
                    });
                }
            }
            bridge.step(kind, entries)?;
        }
    }
    let rest = end.checked_sub(bridge.level)?;
    bridge.step(M::Other, single(C::Remainder, rest))?;
    bridge.total(M::End, end);
    Ok(bridge.steps)
}

/// The value of one movement, where it is known.
pub(super) fn value_of(movements: &[PortfolioMovement], kind: M) -> Option<Amount> {
    movements
        .iter()
        .find(|movement| movement.kind == kind)
        .map(|movement| movement.value)
}

/// The fees paid for each dollar of gross gains, in percent.
pub(super) fn fees_to_gains(movements: &[PortfolioMovement]) -> Option<f64> {
    let gains = value_of(movements, M::Gains).filter(|gains| gains.units() > 0)?;
    let fees = value_of(movements, M::Fees)?;
    Some(-(fees.units() as f64) / gains.units() as f64 * 100.0)
}
