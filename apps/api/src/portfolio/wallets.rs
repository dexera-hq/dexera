//! The portfolio of linked wallets. Equity and P&L are the venue's own figures. What fills, funding
//! and transfers add up to is shown beside them where the whole period was read, and is absent where
//! it was not: no opening balance, fee or result is made up.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::{
    MAX_LISTED, MAX_OBSERVATIONS, PortfolioError,
    amount::{PortfolioAmount as Amount, PortfolioPrice, PortfolioQuantity, rounded},
    calculate::{Closed, DAY_MS, drawdown, empty, exposure, relative_change, statistics_of},
    models::*,
};
use crate::{
    clock::Timestamp,
    market::DataSource,
    wallets::{
        ledger::{Ledger, OTHER_MARKETS, Position, Sums, Trip},
        store::StoredLedger,
        units::{Fixed, Unreadable},
    },
};

/// Markets one movement lists; the rest share a line.
const MAX_ENTRIES: usize = 500;
const MAX_POSITIONS: usize = 256;
const MAX_BALANCES: usize = 100;
const MAX_ASSET_SERIES: usize = 8;

impl From<Unreadable> for PortfolioError {
    fn from(_: Unreadable) -> Self {
        Self
    }
}

/// `value` in units of `scale` to the whole, rounded half away from zero.
fn scaled(value: Fixed, scale: i64) -> Result<i64, PortfolioError> {
    rounded(
        i128::from(value.units()) * i128::from(scale),
        i128::from(Fixed::SCALE),
    )
}

fn cents(value: Fixed) -> Result<Amount, PortfolioError> {
    Amount::new(scaled(value, Amount::SCALE)?)
}

fn price(value: Fixed) -> Result<PortfolioPrice, PortfolioError> {
    PortfolioPrice::new(scaled(value.abs()?, PortfolioPrice::SCALE)?)
}

fn quantity(value: Fixed) -> Result<PortfolioQuantity, PortfolioError> {
    PortfolioQuantity::new(scaled(value.abs()?, PortfolioQuantity::SCALE)?)
}

fn side(short: bool) -> PortfolioSide {
    if short {
        PortfolioSide::Short
    } else {
        PortfolioSide::Long
    }
}

/// A market without its kind: "BTC", or "dex:TSLA".
fn asset(market: &str) -> String {
    market.trim_end_matches("-PERP").to_owned()
}

fn day(at: Timestamp) -> i64 {
    at.unix_ms().div_euclid(DAY_MS)
}

/// One day all the wallets were observed on, and what happened since the one before.
#[derive(Default)]
struct Row {
    at: Option<Timestamp>,
    equity: Fixed,
    pnl: Fixed,
    markets: BTreeMap<String, Sums>,
    flows: Fixed,
    flows_unknown: bool,
}

fn add(to: &mut Sums, more: &Sums) -> Result<(), Unreadable> {
    to.gains = to.gains.plus(more.gains)?;
    to.losses = to.losses.plus(more.losses)?;
    to.fees = to.fees.plus(more.fees)?;
    to.funding = to.funding.plus(more.funding)?;
    to.unknown |= more.unknown;
    Ok(())
}

/// The days every wallet was observed on, oldest first. A day one of them lacks is left out, and
/// what happened on it belongs to the next.
fn rows(ledgers: &[&Ledger]) -> Result<Vec<Row>, PortfolioError> {
    // A wallet the venue never saw has nothing to add, and its days would only take days away.
    let mut active: Vec<&Ledger> = ledgers
        .iter()
        .copied()
        .filter(|ledger| !ledger.untouched())
        .collect();
    if active.is_empty() {
        active.extend(ledgers.first());
    }
    let days = |ledger: &Ledger| -> BTreeSet<i64> {
        ledger
            .points
            .iter()
            .map(|(point, _)| day(point.at))
            .collect()
    };
    let Some(common) = active
        .iter()
        .map(|ledger| days(ledger))
        .reduce(|a, b| a.intersection(&b).copied().collect())
    else {
        return Ok(Vec::new());
    };
    let mut rows: BTreeMap<i64, Row> = BTreeMap::new();
    for ledger in active {
        let mut pending = Row::default();
        for (index, (point, interval)) in ledger.points.iter().enumerate() {
            for (market, sums) in &interval.markets {
                add(pending.markets.entry(market.clone()).or_default(), sums)?;
            }
            pending.flows = pending.flows.plus(interval.flows)?;
            pending.flows_unknown |= interval.flows_unknown;
            let today = day(point.at);
            let last_today = ledger
                .points
                .get(index + 1)
                .is_none_or(|(next, _)| day(next.at) != today);
            if !last_today || !common.contains(&today) {
                continue;
            }
            let done = std::mem::take(&mut pending);
            let row = rows.entry(today).or_default();
            row.at = Some(row.at.map_or(point.at, |at| at.max(point.at)));
            row.equity = row.equity.plus(point.equity)?;
            row.pnl = row.pnl.plus(point.pnl)?;
            row.flows = row.flows.plus(done.flows)?;
            row.flows_unknown |= done.flows_unknown;
            for (market, sums) in done.markets {
                add(row.markets.entry(market).or_default(), &sums)?;
            }
        }
    }
    let mut rows: Vec<Row> = rows.into_values().collect();
    if rows.len() > MAX_OBSERVATIONS {
        rows.drain(..rows.len() - MAX_OBSERVATIONS);
    }
    Ok(rows)
}

/// Whether everything the ledger would have had to read after `start` was read.
fn covers(ledger: &Ledger, start: Timestamp) -> bool {
    let from = start + Timestamp::RESOLUTION;
    ledger.complete
        && ledger.caught_up()
        && [ledger.fills, ledger.funding, ledger.flows]
            .iter()
            .all(|stream| stream.from <= from)
}

fn trade_id(stored: &StoredLedger, number: u32) -> String {
    let wallet = stored.wallet.id.to_string();
    format!("{}-{number}", wallet.get(..8).unwrap_or(&wallet))
}

fn trade_of(id: String, trip: &Trip) -> Result<PortfolioTrade, PortfolioError> {
    let whole = trip.whole();
    let known = |value: Fixed| whole.then(|| cents(value)).transpose();
    Ok(PortfolioTrade {
        id,
        asset: asset(&trip.market),
        instrument: trip.market.clone(),
        side: side(trip.short),
        // Of a trade opened before the history, only what it closed is known.
        quantity: quantity(if trip.opened.is_some() {
            trip.entered
        } else {
            trip.exited
        })?,
        entry_at_ms: trip.opened,
        entry_price: match trip.opened {
            Some(_) => trip
                .entry_value
                .over(trip.entered)?
                .map(price)
                .transpose()?,
            None => None,
        },
        entry_fee: None,
        exit: match (trip.closed, trip.exit_value.over(trip.exited)?) {
            (Some(at_ms), Some(exit)) => Some(PortfolioExit {
                at_ms,
                price: price(exit)?,
                fee: None,
            }),
            _ => None,
        },
        note: String::new(),
        gross_pnl: known(trip.gross)?,
        net_pnl: trip
            .net()?
            .filter(|_| trip.closed.is_some())
            .map(cents)
            .transpose()?,
        fees: known(trip.fees)?,
        funding: known(trip.funding)?,
        liquidated: trip.liquidated,
    })
}

fn position_of(
    id: String,
    position: &Position,
    trip: Option<&Trip>,
) -> Result<PortfolioPosition, PortfolioError> {
    let size = position.size.abs()?;
    let whole = trip.filter(|trip| trip.whole());
    Ok(PortfolioPosition {
        trade: PortfolioTrade {
            id,
            asset: asset(&position.market),
            instrument: position.market.clone(),
            side: side(position.size.sign() < 0),
            quantity: quantity(size)?,
            entry_at_ms: trip.and_then(|trip| trip.opened),
            entry_price: position.entry_price.map(price).transpose()?,
            entry_fee: None,
            exit: None,
            note: String::new(),
            gross_pnl: Some(cents(position.unrealized)?),
            net_pnl: None,
            fees: whole.map(|trip| cents(trip.fees)).transpose()?,
            funding: Some(cents(position.funding)?),
            liquidated: false,
        },
        mark_price: position
            .value
            .over(size)?
            .map(price)
            .transpose()?
            .unwrap_or_default(),
        unrealized: cents(position.unrealized)?,
        notional: cents(position.value)?,
        leverage: Some(position.leverage),
        liquidation_price: position.liquidation_price.map(price).transpose()?,
    })
}

/// A closed trade of the period.
struct Done<'a> {
    id: String,
    trip: &'a Trip,
    closed: Timestamp,
    net: Option<Amount>,
}

impl Done<'_> {
    fn results(&self) -> Result<Option<Closed>, PortfolioError> {
        let (Some(net), Some(opened)) = (self.net, self.trip.opened) else {
            return Ok(None);
        };
        Ok(Some(Closed {
            gross: cents(self.trip.gross)?,
            net,
            fees: cents(self.trip.fees)?,
            held_ms: self.closed.unix_ms() - opened.unix_ms(),
        }))
    }
}

fn closed_trades<'a>(
    chosen: &[(&'a StoredLedger, &'a Ledger)],
    start: Timestamp,
    end: Timestamp,
) -> Result<Vec<Done<'a>>, PortfolioError> {
    let mut done = Vec::new();
    for (stored, ledger) in chosen {
        for trip in &ledger.trips {
            if let Some(closed) = trip.closed
                && closed > start
                && closed <= end
            {
                done.push(Done {
                    id: trade_id(stored, trip.number),
                    trip,
                    closed,
                    net: trip.net()?.map(cents).transpose()?,
                });
            }
        }
    }
    done.sort_by(|a, b| b.closed.cmp(&a.closed).then_with(|| a.id.cmp(&b.id)));
    Ok(done)
}

fn movements(
    rows: &[Row],
    start: Amount,
    end: Amount,
    transfers: Option<Amount>,
    whole: bool,
) -> Result<Vec<PortfolioMovement>, PortfolioError> {
    use PortfolioContributionKind as C;
    use PortfolioMovementKind as M;
    let total = |kind, value| PortfolioMovement {
        kind,
        value,
        from: Amount::ZERO,
        to: value,
        entries: vec![PortfolioContribution {
            id: "account".into(),
            kind: C::Account,
            trade_id: None,
            value,
        }],
    };
    let mut markets: BTreeMap<&str, Sums> = BTreeMap::new();
    for row in rows {
        for (market, sums) in &row.markets {
            let room = markets.len() < MAX_ENTRIES || markets.contains_key(market.as_str());
            let line = if room { market.as_str() } else { OTHER_MARKETS };
            add(markets.entry(line).or_default(), sums)?;
        }
    }
    let mut steps: Vec<(M, Vec<PortfolioContribution>)> = Vec::new();
    if let Some(value) = transfers {
        steps.push((
            M::Transfers,
            vec![PortfolioContribution {
                id: "transfers".into(),
                kind: C::Transfers,
                trade_id: None,
                value,
            }],
        ));
    }
    if whole {
        for kind in [M::Gains, M::Losses, M::Funding, M::Fees] {
            let mut entries = Vec::new();
            for (market, sums) in &markets {
                let value = cents(match kind {
                    M::Gains => sums.gains,
                    M::Losses => sums.losses,
                    M::Funding => sums.funding,
                    _ => sums.fees.negated()?,
                })?;
                if value != Amount::ZERO {
                    entries.push(PortfolioContribution {
                        id: (*market).to_owned(),
                        kind: C::Market,
                        trade_id: None,
                        value,
                    });
                }
            }
            steps.push((kind, entries));
        }
    }
    let mut result = vec![total(M::Start, start)];
    let mut level = start;
    let mut push = |kind, entries: Vec<PortfolioContribution>, level: &mut Amount| {
        let value = Amount::sum(entries.iter().map(|entry| entry.value))?;
        let from = *level;
        *level = level.checked_add(value)?;
        result.push(PortfolioMovement {
            kind,
            value,
            from,
            to: *level,
            entries,
        });
        Ok::<_, PortfolioError>(())
    };
    for (kind, entries) in steps {
        push(kind, entries, &mut level)?;
    }
    // Open P&L, spot prices, vaults and anything not read: what is left of the venue's change.
    let rest = end.checked_sub(level)?;
    let remainder = PortfolioContribution {
        id: "remainder".into(),
        kind: C::Remainder,
        trade_id: None,
        value: rest,
    };
    push(M::Other, vec![remainder], &mut level)?;
    result.push(total(M::End, end));
    Ok(result)
}

fn holdings(chosen: &[(&StoredLedger, &Ledger)]) -> Result<Vec<PortfolioPosition>, PortfolioError> {
    let mut positions = Vec::new();
    for (stored, ledger) in chosen {
        for position in &ledger.holdings.positions {
            // Only a trade that agrees with the venue's position is that position's.
            let trip = ledger
                .tracked
                .get(&position.market)
                .filter(|tracked| tracked.size == position.size && ledger.caught_up())
                .and_then(|tracked| tracked.trip.as_ref());
            let id = match trip {
                Some(trip) => trade_id(stored, trip.number),
                None => format!("{}-{}", trade_id(stored, 0), positions.len()),
            };
            positions.push(position_of(id, position, trip)?);
        }
    }
    positions.sort_by(|a, b| {
        b.notional
            .cmp(&a.notional)
            .then_with(|| a.trade.id.cmp(&b.trade.id))
    });
    Ok(positions)
}

fn balances(chosen: &[(&StoredLedger, &Ledger)]) -> Result<Vec<PortfolioBalance>, PortfolioError> {
    let mut tokens: BTreeMap<&str, (Fixed, Option<Fixed>)> = BTreeMap::new();
    for (_, ledger) in chosen {
        for balance in &ledger.holdings.balances {
            match tokens.get_mut(balance.token.as_str()) {
                Some((total, value)) => {
                    *total = total.plus(balance.total)?;
                    *value = match (*value, balance.value) {
                        (Some(a), Some(b)) => Some(a.plus(b)?),
                        _ => None,
                    };
                }
                None => {
                    tokens.insert(&balance.token, (balance.total, balance.value));
                }
            }
        }
    }
    let mut list = tokens.into_iter().collect::<Vec<_>>();
    list.sort_by_key(|(_, (_, value))| std::cmp::Reverse(*value));
    list.truncate(MAX_BALANCES);
    list.into_iter()
        .map(|(token, (total, value))| {
            let text = PortfolioQuantity::new(scaled(total, PortfolioQuantity::SCALE)?)?.decimal();
            Ok(PortfolioBalance {
                token: token.to_owned(),
                total: text,
                value: value.map(cents).transpose()?,
            })
        })
        .collect()
}

/// A sum that is unknown when any part of it is.
fn whole_sum(
    values: impl Iterator<Item = Option<Fixed>>,
) -> Result<Option<Amount>, PortfolioError> {
    let mut sum = Fixed::ZERO;
    for value in values {
        let Some(value) = value else { return Ok(None) };
        sum = sum.plus(value)?;
    }
    Ok(Some(cents(sum)?))
}

/// Where the period starts among `rows`: the last day at or before its length ago, or the first.
fn opening(rows: &[Row], period: PortfolioPeriod) -> usize {
    let days = match period {
        PortfolioPeriod::Week => 7,
        PortfolioPeriod::Month => 30,
        PortfolioPeriod::All => return 0,
    };
    let Some(end) = rows.last().and_then(|row| row.at) else {
        return 0;
    };
    let wanted = day(end) - days;
    rows.iter()
        .rposition(|row| row.at.is_some_and(|at| day(at) <= wanted))
        .unwrap_or(0)
}

/// Cumulative net realized results by asset over the points, from whole trades.
fn series(
    done: &[Done],
    points: &[PortfolioPoint],
) -> Result<Vec<PortfolioAssetSeries>, PortfolioError> {
    let mut by_asset: HashMap<String, Vec<&Done>> = HashMap::new();
    for trade in done.iter().filter(|trade| trade.net.is_some()) {
        by_asset
            .entry(asset(&trade.trip.market))
            .or_default()
            .push(trade);
    }
    let mut assets: Vec<_> = by_asset.into_iter().collect();
    assets.sort_by(|(a, x), (b, y)| y.len().cmp(&x.len()).then_with(|| a.cmp(b)));
    assets.truncate(MAX_ASSET_SERIES);
    assets
        .into_iter()
        .map(|(asset, trades)| {
            let results = trades
                .iter()
                .filter_map(|trade| trade.results().transpose())
                .collect::<Result<Vec<_>, _>>()?;
            let values = points
                .iter()
                .map(|point| {
                    Amount::sum(
                        trades
                            .iter()
                            .filter(|trade| trade.closed <= point.at_ms)
                            .filter_map(|trade| trade.net),
                    )
                })
                .collect::<Result<Vec<_>, _>>()?;
            Ok(PortfolioAssetSeries {
                asset,
                stats: statistics_of(&results)?,
                flat: values.windows(2).all(|pair| pair[0] == pair[1]),
                values,
                change_pct: None,
            })
        })
        .collect()
}

pub fn snapshot(
    stored: &[&StoredLedger],
    source: DataSource,
    query: &PortfolioQuery,
    now: Timestamp,
) -> Result<PortfolioSnapshot, PortfolioError> {
    let chosen: Vec<(&StoredLedger, &Ledger)> = stored
        .iter()
        .filter_map(|stored| stored.ledger.as_ref().map(|ledger| (*stored, ledger)))
        .collect();
    let ledgers: Vec<&Ledger> = chosen.iter().map(|(_, ledger)| *ledger).collect();
    // The oldest reading, so nothing looks newer than its oldest part.
    let as_of = ledgers.iter().map(|ledger| ledger.holdings.at).min();
    let prices = PortfolioPrices {
        source,
        as_of_ms: as_of.unwrap_or(now),
        stale: false,
    };
    let mut response = empty(PortfolioSource::Hyperliquid, prices, query.period, now)?;
    response.observed_at_ms = prices.as_of_ms;
    let all = rows(&ledgers)?;
    response.available_from_ms = all.first().and_then(|row| row.at);
    let shown = &all[opening(&all, query.period)..];
    let (Some(first), Some(last)) = (shown.first(), shown.last()) else {
        return Ok(response);
    };
    let (Some(start), Some(end)) = (first.at, last.at) else {
        return Ok(response);
    };

    let during = &shown[1..];
    // Days are grouped by wallet, so a wallet's own opening may be a little before or after `start`:
    // it is covered when its first day here is.
    let read = ledgers.iter().all(|ledger| {
        let own = ledger
            .points
            .iter()
            .rev()
            .find(|(point, _)| day(point.at) == day(start))
            .map(|(point, _)| point.at);
        ledger.untouched() || own.is_some_and(|own| covers(ledger, own))
    });
    let flows_known = read && during.iter().all(|row| !row.flows_unknown);
    let whole = read
        && during
            .iter()
            .all(|row| row.markets.values().all(|sums| !sums.unknown));
    let transfers = if flows_known {
        let mut sum = Fixed::ZERO;
        for row in during {
            sum = sum.plus(row.flows)?;
        }
        Some(cents(sum)?)
    } else {
        None
    };
    // Days money came or went are not losses or gains, so percentages of equity say nothing then.
    let still = flows_known && during.iter().all(|row| row.flows == Fixed::ZERO);

    let mut points = Vec::with_capacity(shown.len());
    let mut realized = Fixed::ZERO;
    let mut peak = cents(first.equity)?;
    for (index, row) in shown.iter().enumerate() {
        if index > 0 {
            for sums in row.markets.values() {
                realized = realized
                    .plus(sums.gains)?
                    .plus(sums.losses)?
                    .plus(sums.funding)?
                    .minus(sums.fees)?;
            }
        }
        let equity = cents(row.equity)?;
        peak = peak.max(equity);
        points.push(PortfolioPoint {
            at_ms: row.at.ok_or(PortfolioError)?,
            cash: None,
            equity,
            unrealized: None,
            pnl: Some(cents(row.pnl.minus(first.pnl)?)?),
            realized: whole.then(|| cents(realized)).transpose()?,
            drawdown_pct: if still { drawdown(equity, peak) } else { None },
        });
    }
    let opened = points.first().ok_or(PortfolioError)?.clone();
    let closed = points.last().ok_or(PortfolioError)?.clone();
    let change = closed.equity.checked_sub(opened.equity)?;
    let pnl = closed.pnl.unwrap_or_default();

    let done = closed_trades(&chosen, start, end)?;
    let trades_from = ledgers
        .iter()
        .map(|ledger| ledger.fills.from.max(ledger.trips_from))
        .max()
        .unwrap_or(start);
    let known = read
        && ledgers
            .iter()
            .all(|ledger| ledger.untouched() || ledger.trips_from <= start);
    let results = done
        .iter()
        .filter_map(|trade| trade.results().transpose())
        .collect::<Result<Vec<_>, _>>()?;
    let search = query.search.trim().to_lowercase();
    let matching: Vec<&Done> = done
        .iter()
        .filter(|trade| {
            format!("{} {}", asset(&trade.trip.market), trade.id)
                .to_lowercase()
                .contains(&search)
                && query
                    .side
                    .is_none_or(|wanted| side(trade.trip.short) == wanted)
                && match query.outcome {
                    PortfolioOutcome::All => true,
                    PortfolioOutcome::Wins => trade.net.is_some_and(|net| net.units() > 0),
                    PortfolioOutcome::Losses => trade.net.is_some_and(|net| net.units() < 0),
                }
        })
        .collect();

    // The newest of the period, and the newest that match a search, which may reach past those.
    let newest: Vec<&Done> = done.iter().take(MAX_LISTED).collect();
    let found: Vec<&Done> = matching.iter().copied().take(MAX_LISTED).collect();
    let listed: BTreeMap<&str, &Done> = newest
        .iter()
        .chain(&found)
        .map(|trade| (trade.id.as_str(), *trade))
        .collect();
    let mut positions = holdings(&chosen)?;
    let assets: BTreeSet<String> = positions
        .iter()
        .map(|position| position.trade.asset.clone())
        .collect();
    response.exposure = exposure(&positions, &assets)?;
    response.exposure.pairs.truncate(MAX_POSITIONS);
    response.exposure.assets.truncate(MAX_POSITIONS);
    positions.truncate(MAX_POSITIONS);
    response.trades = listed
        .values()
        .map(|trade| trade_of(trade.id.clone(), trade.trip))
        .collect::<Result<_, _>>()?;
    let ids = |list: &[&Done]| list.iter().map(|trade| trade.id.clone()).collect();
    response.closed_ids = ids(&newest);
    response.filtered_ids = ids(&found);
    response.filtered_net = Amount::sum(matching.iter().filter_map(|trade| trade.net))?;
    if known {
        response.stats = Some(statistics_of(&results)?);
        response.assets = series(&done, &points)?;
        response.visible_assets = response
            .assets
            .iter()
            .map(|series| series.asset.clone())
            .collect();
    }
    response.movements = movements(during, opened.equity, closed.equity, transfers, whole)?;
    let moved = |kind| {
        response
            .movements
            .iter()
            .find(|movement| movement.kind == kind)
            .map(|movement| movement.value)
    };
    response.insights = PortfolioInsights {
        change,
        fees_to_gains_pct: match (
            moved(PortfolioMovementKind::Gains),
            moved(PortfolioMovementKind::Fees),
        ) {
            (Some(gains), Some(fees)) if gains.units() > 0 => {
                Some(-(fees.units() as f64) / gains.units() as f64 * 100.0)
            }
            _ => None,
        },
        unrealized_share_pct: None,
    };
    response.changes.equity = still
        .then(|| relative_change(closed.equity, Some(opened.equity)))
        .flatten();
    response.max_drawdown_pct = still.then(|| {
        points
            .iter()
            .filter_map(|point| point.drawdown_pct)
            .fold(0.0, f64::min)
    });
    response.wallets = Some(PortfolioWallets {
        included: u32::try_from(chosen.len()).map_err(|_| PortfolioError)?,
        unread: u32::try_from(stored.len() - chosen.len()).map_err(|_| PortfolioError)?,
        covered: whole && known && flows_known,
        trades_from_ms: trades_from,
        partial_trades: u32::try_from(done.len() - results.len()).map_err(|_| PortfolioError)?,
        trades_cut: done.len() > MAX_LISTED,
        transfers,
        difference: transfers
            .map(|transfers| change.checked_sub(pnl)?.checked_sub(transfers))
            .transpose()?,
        position_differences: ledgers
            .iter()
            .all(|ledger| ledger.complete && ledger.caught_up())
            .then(|| {
                let count: usize = ledgers
                    .iter()
                    .map(|ledger| ledger.position_differences())
                    .sum();
                u32::try_from(count).unwrap_or(u32::MAX)
            }),
        vaults: whole_sum(ledgers.iter().map(|ledger| ledger.holdings.vaults))?,
        sub_accounts: ledgers
            .iter()
            .map(|ledger| ledger.holdings.sub_accounts)
            .sum(),
        balances: balances(&chosen)?,
    });
    response.positions = positions;
    response.current = Some(closed);
    response.curve = points;
    Ok(response)
}

#[cfg(test)]
#[path = "wallets_tests.rs"]
mod tests;
