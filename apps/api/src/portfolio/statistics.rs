//! Figures over closed trades. Ratios without a divisor are absent, never zero.

use std::time::Duration;

use super::{PortfolioError, amount::PortfolioAmount as Amount, models::PortfolioStatistics};
use crate::clock::DAY;

/// A closed trade's results.
pub(super) struct Closed {
    pub net: Amount,
    pub held: Duration,
}

/// The nearest cent, ties toward positive infinity.
fn mean(total: Amount, count: usize) -> Result<Option<Amount>, PortfolioError> {
    if count == 0 {
        return Ok(None);
    }
    let count = i64::try_from(count).map_err(|_| PortfolioError)?;
    let value = total.units();
    Amount::new(value.div_euclid(count) + i64::from(value.rem_euclid(count) * 2 >= count)).map(Some)
}

pub(super) fn statistics(trades: &[Closed]) -> Result<PortfolioStatistics, PortfolioError> {
    let count = trades.len();
    let net = trades.iter().map(|trade| trade.net);
    let won = net.clone().filter(|net| net.units() > 0);
    let lost = net.clone().filter(|net| net.units() < 0);
    let (wins, losses) = (won.clone().count(), lost.clone().count());
    let (winning, losing) = (Amount::sum(won)?, Amount::sum(lost)?);
    let realized = Amount::sum(net.clone())?;
    let days = |trade: &Closed| trade.held.as_secs_f64() / DAY.as_secs_f64();
    let each = |value: f64| value / count as f64;
    Ok(PortfolioStatistics {
        count: u32::try_from(count).map_err(|_| PortfolioError)?,
        wins: u32::try_from(wins).map_err(|_| PortfolioError)?,
        losses: u32::try_from(losses).map_err(|_| PortfolioError)?,
        realized,
        win_rate: (count > 0).then(|| each(wins as f64) * 100.0),
        profit_factor: (losses > 0).then(|| winning.units() as f64 / -(losing.units() as f64)),
        average: mean(realized, count)?,
        average_win: mean(winning, wins)?,
        average_loss: mean(losing, losses)?,
        payoff: (wins > 0 && losses > 0).then(|| {
            (winning.units() as f64 / wins as f64) / (-(losing.units() as f64) / losses as f64)
        }),
        holding_days: (count > 0).then(|| each(trades.iter().map(days).sum())),
        best: net.clone().max(),
        worst: net.min(),
    })
}
