//! The portfolio of linked wallets. Equity and P&L are the venue's own figures. What fills, funding
//! and transfers add up to is shown beside them where the whole period was read, and is absent where
//! it was not: no opening balance, fee or result is made up.

use super::{
    MAX_OBSERVATIONS, PortfolioError,
    amount::{PortfolioAmount as Amount, cents, whole_sum},
    days::{Day, covers, days, opening},
    holdings::{balances, exposure, positions},
    models::{
        PortfolioAssetSeries, PortfolioCurrency, PortfolioMovement, PortfolioPeriod,
        PortfolioPoint, PortfolioQuery, PortfolioSnapshot, PortfolioStatistics, PortfolioWallets,
    },
    movements::{fees_to_gains, movements},
    statistics::statistics,
    trades::Trades,
};
use crate::{
    clock::Timestamp,
    market::DataSource,
    wallets::{
        ledger::MAX_POSITIONS,
        store::{ReadWallet, StoredLedger},
        units::Fixed,
    },
};

/// Raised when a figure changes its meaning.
const VERSION: u8 = 4;

pub fn snapshot(
    stored: &[&StoredLedger],
    source: DataSource,
    query: &PortfolioQuery,
    now: Timestamp,
) -> Result<PortfolioSnapshot, PortfolioError> {
    let wallets: Vec<ReadWallet> = stored.iter().filter_map(|stored| stored.read()).collect();
    let ledgers: Vec<_> = wallets.iter().map(|read| read.ledger).collect();
    let all = days(&ledgers)?;
    let shown = &all[opening(&all, query.period)..];
    let mut positions = positions(&wallets)?;
    let exposure = exposure(&positions)?;
    positions.truncate(MAX_POSITIONS);
    let Period {
        coverage,
        curve,
        movements,
        trades,
        stats,
        assets,
    } = Period::of(shown, &wallets, query.period)?;
    let max_drawdown_pct = curve
        .iter()
        .filter_map(|point| point.drawdown_pct)
        .reduce(f64::min);
    let mut assets = assets;
    let mut curve = curve;
    if curve.len() > MAX_OBSERVATIONS {
        let indices: Vec<_> = (0..MAX_OBSERVATIONS)
            .map(|i| i * (curve.len() - 1) / (MAX_OBSERVATIONS - 1))
            .collect();
        for asset in &mut assets {
            asset.values = indices.iter().map(|&i| asset.values[i]).collect();
        }
        let mut keep = indices.into_iter().peekable();
        curve = curve
            .into_iter()
            .enumerate()
            .filter_map(|(i, p)| keep.next_if_eq(&i).map(|_| p))
            .collect();
    }
    let listed = trades.listed(query)?;
    Ok(PortfolioSnapshot {
        source,
        currency: PortfolioCurrency::Usd,
        calculation_version: VERSION,
        // The oldest reading, so nothing looks newer than its oldest part.
        observed_at_ms: ledgers
            .iter()
            .map(|ledger| ledger.holdings.at)
            .min()
            .unwrap_or(now),
        available_from_ms: all.first().map(|day| day.at),
        period: query.period,
        equity_change_pct: match (curve.first(), curve.last()) {
            (Some(first), Some(last)) if coverage.still => change(first.equity, last.equity),
            _ => None,
        },
        max_drawdown_pct,
        stats,
        closed_count: count(trades.len())?,
        matching_count: count(listed.matching_count)?,
        trade_offset: count(listed.offset)?,
        trades: listed.trades,
        closed_ids: listed.closed_ids,
        filtered_ids: listed.filtered_ids,
        filtered_net: listed.filtered_net,
        positions,
        assets,
        exposure,
        fees_to_gains_pct: fees_to_gains(&movements),
        wallets: PortfolioWallets {
            included: count(wallets.len())?,
            unread: count(stored.len() - wallets.len())?,
            covered: coverage.whole && coverage.trades && coverage.transfers.is_some(),
            trades_from_ms: ledgers.iter().map(|ledger| ledger.history_from()).max(),
            partial_trades: count(trades.len() - trades.results()?.len())?,
            trades_cut: trades.cut(),
            transfers: coverage.transfers,
            difference: difference(&curve, coverage.transfers)?,
            position_differences: ledgers
                .iter()
                .all(|ledger| ledger.settled())
                .then(|| ledgers.iter().map(|ledger| ledger.position_differences()))
                .map(|counts| count(counts.sum()))
                .transpose()?,
            vaults: whole_sum(ledgers.iter().map(|ledger| ledger.holdings.vaults))?,
            sub_accounts: ledgers
                .iter()
                .map(|ledger| ledger.holdings.sub_accounts)
                .sum(),
            balances: balances(&wallets)?,
        },
        movements,
        curve,
    })
}

fn count(value: usize) -> Result<u32, PortfolioError> {
    u32::try_from(value).map_err(|_| PortfolioError)
}

/// Relative change in percent. Nothing can be said of a change from zero.
fn change(from: Amount, to: Amount) -> Option<f64> {
    (from != Amount::ZERO)
        .then(|| (to.units() - from.units()) as f64 / from.units().unsigned_abs() as f64 * 100.0)
}

/// How far the venue's change in equity is from its P&L and the transfers read.
fn difference(
    curve: &[PortfolioPoint],
    transfers: Option<Amount>,
) -> Result<Option<Amount>, PortfolioError> {
    let (Some(first), Some(last), Some(transfers)) = (curve.first(), curve.last(), transfers)
    else {
        return Ok(None);
    };
    let moved = last.equity.checked_sub(first.equity)?;
    moved
        .checked_sub(last.pnl)?
        .checked_sub(transfers)
        .map(Some)
}

/// How much of a period is known.
#[derive(Default)]
struct Coverage {
    /// Every fill, fee and funding payment was read and has a value in dollars.
    whole: bool,
    /// Every trade that closed is still kept.
    trades: bool,
    /// Deposits less withdrawals, when all of them are known.
    transfers: Option<Amount>,
    /// Nothing came or went. Otherwise percentages of equity would call it a loss or a gain.
    still: bool,
}

impl Coverage {
    fn of(first: &Day, during: &[Day], wallets: &[ReadWallet]) -> Result<Self, PortfolioError> {
        let read = wallets.iter().all(|read| covers(read.ledger, first.at));
        let markets = || during.iter().flat_map(|day| day.since.markets.values());
        let transfers = whole_sum(during.iter().map(|day| day.since.known_flows()))?;
        Ok(Self {
            whole: read && markets().all(|sums| !sums.unknown),
            trades: false,
            transfers: transfers.filter(|_| read),
            still: read
                && during
                    .iter()
                    .all(|day| day.since.known_flows() == Some(Fixed::ZERO)),
        })
    }
}

/// What the query's period amounts to; nothing when no day of it was observed.
struct Period<'a> {
    coverage: Coverage,
    curve: Vec<PortfolioPoint>,
    movements: Vec<PortfolioMovement>,
    trades: Trades<'a>,
    stats: Option<PortfolioStatistics>,
    assets: Vec<PortfolioAssetSeries>,
}

impl<'a> Period<'a> {
    fn of(
        days: &[Day],
        wallets: &[ReadWallet<'a>],
        period: PortfolioPeriod,
    ) -> Result<Self, PortfolioError> {
        let end = wallets
            .iter()
            .map(|read| read.ledger.holdings.at)
            .max()
            .unwrap_or(crate::wallets::ledger::HISTORY_START);
        let start = match period {
            PortfolioPeriod::All => crate::wallets::ledger::HISTORY_START,
            PortfolioPeriod::Week => end - crate::clock::days(7),
            PortfolioPeriod::Month => end - crate::clock::days(30),
        };
        let trades = Trades::closed(wallets, start, end)?;
        let known = !wallets.is_empty()
            && wallets.iter().all(|read| {
                let ledger = read.ledger;
                ledger.settled()
                    && ledger.fills.from <= start + Timestamp::RESOLUTION
                    && ledger.funding.from <= start + Timestamp::RESOLUTION
                    && ledger.trips_from <= start
            });
        let stats = known.then(|| statistics(&trades.results()?)).transpose()?;
        let [first, during @ ..] = days else {
            return Ok(Self {
                coverage: Coverage::default(),
                curve: Vec::new(),
                movements: Vec::new(),
                trades,
                stats,
                assets: Vec::new(),
            });
        };
        let mut coverage = Coverage::of(first, during, wallets)?;
        coverage.trades = known;
        let curve = curve(days, first, &coverage)?;
        let last = days.last().unwrap_or(first);
        Ok(Self {
            movements: movements(
                during,
                cents(first.equity)?,
                cents(last.equity)?,
                coverage.transfers,
                coverage.whole,
            )?,
            stats,
            assets: if coverage.trades {
                trades.series(&curve)?
            } else {
                Vec::new()
            },
            coverage,
            curve,
            trades,
        })
    }
}

fn curve(
    days: &[Day],
    first: &Day,
    coverage: &Coverage,
) -> Result<Vec<PortfolioPoint>, PortfolioError> {
    let mut realized = Fixed::ZERO;
    let mut peak = cents(first.equity)?;
    let mut points = Vec::with_capacity(days.len());
    for (index, day) in days.iter().enumerate() {
        // The opening only says where the period starts.
        if index > 0 {
            for sums in day.since.markets.values() {
                realized = realized.plus(sums.net()?)?;
            }
        }
        let equity = cents(day.equity)?;
        peak = peak.max(equity);
        let below = (equity.units() - peak.units()) as f64 / peak.units() as f64 * 100.0;
        points.push(PortfolioPoint {
            at_ms: day.at,
            equity,
            pnl: cents(day.pnl.minus(first.pnl)?)?,
            realized: coverage.whole.then(|| cents(realized)).transpose()?,
            drawdown_pct: (coverage.still && peak.units() > 0).then_some(below),
        });
    }
    Ok(points)
}
