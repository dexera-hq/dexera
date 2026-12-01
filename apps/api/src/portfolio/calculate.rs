//! Provider-independent accounting. Cash checkpoints include events on the opening boundary;
//! windows count events strictly after it. Open notional never contributes to equity.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use super::{
    MAX_ASSETS, MAX_OBSERVATIONS, MAX_SEARCH_CHARS, MAX_TRADES, PortfolioError,
    amount::{PortfolioAmount as Amount, marked, notional},
    models::*,
};
use crate::{
    clock::{DAY, Timestamp},
    market::{InstrumentId, InstrumentKind},
};

/// The demo's products stay well inside an i128.
const MAX_DEMO_QUANTITY: i64 = 1_000_000_000_000;
pub(super) const DAY_MS: i64 = DAY.as_millis() as i64;

pub fn validate_query(query: &PortfolioQuery) -> bool {
    query.search.chars().count() <= MAX_SEARCH_CHARS && !query.search.chars().any(char::is_control)
}

fn validate(records: &PortfolioRecords, now: Timestamp) -> Result<(), PortfolioError> {
    let bad = || Err(PortfolioError);
    if records.observations.len() > MAX_OBSERVATIONS || records.trades.len() > MAX_TRADES {
        return bad();
    }
    let Some(first) = records.observations.first() else {
        return if records.trades.is_empty() {
            Ok(())
        } else {
            bad()
        };
    };
    let last = records.observations.last().ok_or(PortfolioError)?;
    if first.at.unix_ms() < 0
        || last.at > now
        || first.prices.is_empty()
        || first.prices.len() > MAX_ASSETS
        || first
            .prices
            .keys()
            .any(|id| InstrumentId::parse(id).is_none() || !id.ends_with("-PERP"))
        || records
            .observations
            .windows(2)
            .any(|p| p[1].at.unix_ms().checked_sub(p[0].at.unix_ms()) != Some(DAY_MS))
        || records.observations.iter().any(|p| {
            p.prices.keys().ne(first.prices.keys()) || p.prices.values().any(|v| v.units() <= 0)
        })
    {
        return bad();
    }
    let mut ids = HashSet::new();
    for t in &records.trades {
        if t.id.is_empty()
            || t.id.len() > 64
            || !t
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || !ids.insert(&t.id)
            || !t.instrument.is(&t.asset, "USDC", InstrumentKind::Perpetual)
            || !first.prices.contains_key(t.instrument.as_str())
            || !(1..=MAX_DEMO_QUANTITY).contains(&t.quantity.units())
            || t.entry_price.units() <= 0
            || t.entry_fee.units() < 0
            || t.entry_at.unix_ms() < 0
            || t.entry_at > last.at
            || t.note.chars().count() > 400
            || t.exit.as_ref().is_some_and(|exit| {
                exit.at_ms <= t.entry_at
                    || exit.at_ms > last.at
                    || exit.price.units() <= 0
                    || exit.fee.is_none_or(|fee| fee.units() < 0)
            })
        {
            return bad();
        }
    }
    Ok(())
}

pub fn gross(
    trade: &TradeRecord,
    price: super::amount::PortfolioPrice,
) -> Result<Amount, PortfolioError> {
    marked(
        trade.entry_price,
        price,
        trade.quantity,
        trade.side == PortfolioSide::Short,
    )
}

fn exit_fee(exit: &PortfolioExit) -> Amount {
    exit.fee.unwrap_or_default()
}

fn fees(trade: &TradeRecord) -> Result<Amount, PortfolioError> {
    trade
        .entry_fee
        .checked_add(trade.exit.as_ref().map_or(Amount::ZERO, exit_fee))
}

pub fn net(trade: &TradeRecord) -> Result<Amount, PortfolioError> {
    match &trade.exit {
        Some(exit) => gross(trade, exit.price)?.checked_sub(fees(trade)?),
        None => Ok(Amount::ZERO),
    }
}

fn latent(trade: &TradeRecord, point: &MarkObservation) -> Result<Amount, PortfolioError> {
    if trade.entry_at <= point.at && trade.exit.as_ref().is_none_or(|exit| exit.at_ms > point.at) {
        gross(
            trade,
            *point
                .prices
                .get(trade.instrument.as_str())
                .ok_or(PortfolioError)?,
        )
    } else {
        Ok(Amount::ZERO)
    }
}

fn at(
    records: &PortfolioRecords,
    point: &MarkObservation,
) -> Result<PortfolioPoint, PortfolioError> {
    let boundary = records.observations.first().ok_or(PortfolioError)?.at;
    let mut cash = records.opening_cash;
    let mut unrealized = Amount::ZERO;
    let mut realized = Amount::ZERO;
    for trade in &records.trades {
        if trade.entry_at > point.at {
            continue;
        }
        if trade.entry_at > boundary {
            cash = cash.checked_sub(trade.entry_fee)?;
        }
        if let Some(exit) = &trade.exit
            && exit.at_ms > boundary
            && exit.at_ms <= point.at
        {
            cash = cash
                .checked_add(gross(trade, exit.price)?)?
                .checked_sub(exit_fee(exit))?;
            realized = realized.checked_add(net(trade)?)?;
        }
        unrealized = unrealized.checked_add(latent(trade, point)?)?;
    }
    let equity = cash.checked_add(unrealized)?;
    // This linear-perpetual slice has no insolvency/liquidation accounting.
    if equity.units() <= 0 {
        return Err(PortfolioError);
    }
    Ok(PortfolioPoint {
        at_ms: point.at,
        cash: Some(cash),
        equity,
        unrealized: Some(unrealized),
        pnl: None,
        realized: Some(realized),
        drawdown_pct: None,
    })
}

pub(super) fn drawdown(equity: Amount, peak: Amount) -> Option<f64> {
    (peak.units() > 0).then(|| (equity.units() - peak.units()) as f64 / peak.units() as f64 * 100.0)
}

fn curve(
    records: &PortfolioRecords,
    from: usize,
    to: usize,
) -> Result<Vec<PortfolioPoint>, PortfolioError> {
    let mut points = records.observations[from..=to]
        .iter()
        .map(|p| at(records, p))
        .collect::<Result<Vec<_>, _>>()?;
    let initial = points[0].realized.unwrap_or_default();
    let mut peak = points[0].equity;
    for point in &mut points {
        peak = peak.max(point.equity);
        point.drawdown_pct = drawdown(point.equity, peak);
        point.realized = point
            .realized
            .map(|realized| realized.checked_sub(initial))
            .transpose()?;
    }
    Ok(points)
}

fn during(trade: &TradeRecord, from: Timestamp, to: Timestamp) -> bool {
    trade
        .exit
        .as_ref()
        .is_some_and(|exit| exit.at_ms > from && exit.at_ms <= to)
}

/// Keep the original display convention for averages: nearest cent, ties toward +infinity.
pub(super) fn mean(total: Amount, count: usize) -> Result<Option<Amount>, PortfolioError> {
    if count == 0 {
        return Ok(None);
    }
    let count = i64::try_from(count).map_err(|_| PortfolioError)?;
    let value = total.units();
    Ok(Some(Amount::new(
        value.div_euclid(count) + i64::from(value.rem_euclid(count) * 2 >= count),
    )?))
}

/// A closed trade's results, for statistics.
pub(super) struct Closed {
    pub gross: Amount,
    pub net: Amount,
    pub fees: Amount,
    pub held_ms: i64,
}

pub fn statistics(trades: &[&TradeRecord]) -> Result<PortfolioStatistics, PortfolioError> {
    let closed = trades
        .iter()
        .map(|trade| {
            let exit = trade.exit.as_ref().ok_or(PortfolioError)?;
            Ok(Closed {
                gross: gross(trade, exit.price)?,
                net: net(trade)?,
                fees: fees(trade)?,
                held_ms: exit.at_ms.unix_ms() - trade.entry_at.unix_ms(),
            })
        })
        .collect::<Result<Vec<_>, PortfolioError>>()?;
    statistics_of(&closed)
}

pub(super) fn statistics_of(trades: &[Closed]) -> Result<PortfolioStatistics, PortfolioError> {
    let results: Vec<Amount> = trades.iter().map(|trade| trade.net).collect();
    let gross_results: Vec<Amount> = trades.iter().map(|trade| trade.gross).collect();
    let wins = results.iter().filter(|v| v.units() > 0).count();
    let losses = results.iter().filter(|v| v.units() < 0).count();
    let winning = Amount::sum(results.iter().copied().filter(|v| v.units() > 0))?;
    let losing = Amount::sum(results.iter().copied().filter(|v| v.units() < 0))?;
    let realized = Amount::sum(results.iter().copied())?;
    let average_win = mean(winning, wins)?;
    let average_loss = mean(losing, losses)?;
    Ok(PortfolioStatistics {
        count: trades.len() as u32,
        wins: wins as u32,
        losses: losses as u32,
        winning,
        losing,
        realized,
        gross_wins: Amount::sum(gross_results.iter().copied().filter(|v| v.units() > 0))?,
        gross_losses: Amount::sum(gross_results.iter().copied().filter(|v| v.units() < 0))?,
        fees: Amount::sum(trades.iter().map(|trade| trade.fees))?,
        win_rate: (!trades.is_empty()).then(|| wins as f64 / trades.len() as f64 * 100.0),
        profit_factor: (losses > 0).then(|| winning.units() as f64 / -(losing.units() as f64)),
        average: mean(realized, trades.len())?,
        average_win,
        average_loss,
        payoff: (wins > 0 && losses > 0).then(|| {
            (winning.units() as f64 / wins as f64) / (-(losing.units() as f64) / losses as f64)
        }),
        holding_days: (!trades.is_empty()).then(|| {
            trades
                .iter()
                .map(|trade| trade.held_ms as f64 / DAY_MS as f64)
                .sum::<f64>()
                / trades.len() as f64
        }),
        best: results.iter().max().copied(),
        worst: results.iter().min().copied(),
    })
}

pub fn relative_change(current: Amount, previous: Option<Amount>) -> Option<f64> {
    previous
        .filter(|p| p.units() != 0)
        .map(|p| (current.units() - p.units()) as f64 / p.units().unsigned_abs() as f64 * 100.0)
}

fn trade_view(
    trade: &TradeRecord,
    last: &MarkObservation,
) -> Result<PortfolioTrade, PortfolioError> {
    let price = trade
        .exit
        .as_ref()
        .map(|e| e.price)
        .or_else(|| last.prices.get(trade.instrument.as_str()).copied())
        .ok_or(PortfolioError)?;
    Ok(PortfolioTrade {
        id: trade.id.clone(),
        asset: trade.asset.clone(),
        instrument: trade.instrument.to_string(),
        side: trade.side,
        quantity: trade.quantity,
        entry_at_ms: Some(trade.entry_at),
        entry_price: Some(trade.entry_price),
        entry_fee: Some(trade.entry_fee),
        exit: trade.exit.clone(),
        note: trade.note.clone(),
        gross_pnl: Some(gross(trade, price)?),
        net_pnl: trade.exit.as_ref().map(|_| net(trade)).transpose()?,
        fees: Some(fees(trade)?),
        funding: None,
        liquidated: false,
    })
}

pub(super) fn exposure(
    positions: &[PortfolioPosition],
    assets: &BTreeSet<String>,
) -> Result<PortfolioExposure, PortfolioError> {
    let side = |side| {
        Amount::sum(
            positions
                .iter()
                .filter(|p| p.trade.side == side)
                .map(|p| p.notional),
        )
    };
    let long = side(PortfolioSide::Long)?;
    let short = side(PortfolioSide::Short)?;
    let gross = long.checked_add(short)?;
    let mut pairs = BTreeMap::new();
    for position in positions {
        let pair =
            pairs
                .entry(&position.trade.instrument)
                .or_insert_with(|| PortfolioPairExposure {
                    instrument: position.trade.instrument.clone(),
                    long: Amount::ZERO,
                    short: Amount::ZERO,
                    gross: Amount::ZERO,
                    net: Amount::ZERO,
                    share_pct: 0.0,
                });
        let side = match position.trade.side {
            PortfolioSide::Long => &mut pair.long,
            PortfolioSide::Short => &mut pair.short,
        };
        *side = side.checked_add(position.notional)?;
    }
    let pairs = pairs
        .into_values()
        .map(|mut pair| {
            pair.gross = pair.long.checked_add(pair.short)?;
            pair.net = pair.long.checked_sub(pair.short)?;
            pair.share_pct = if gross.units() == 0 {
                0.0
            } else {
                pair.gross.units() as f64 / gross.units() as f64 * 100.0
            };
            Ok(pair)
        })
        .collect::<Result<Vec<_>, PortfolioError>>()?
        .into_iter()
        .filter(|pair| pair.gross.units() > 0)
        .collect();
    let assets = assets
        .iter()
        .map(|asset| {
            let notional = Amount::sum(
                positions
                    .iter()
                    .filter(|p| &p.trade.asset == asset)
                    .map(|p| p.notional),
            )?;
            Ok(PortfolioAssetExposure {
                asset: asset.clone(),
                notional,
                share_pct: if gross.units() == 0 {
                    0.0
                } else {
                    notional.units() as f64 / gross.units() as f64 * 100.0
                },
            })
        })
        .collect::<Result<_, PortfolioError>>()?;
    Ok(PortfolioExposure {
        long,
        short,
        gross,
        net: long.checked_sub(short)?,
        assets,
        pairs,
    })
}

fn movements(
    records: &PortfolioRecords,
    from: usize,
    start: &PortfolioPoint,
    end: &PortfolioPoint,
) -> Result<Vec<PortfolioMovement>, PortfolioError> {
    use PortfolioContributionKind as C;
    use PortfolioMovementKind as M;
    let first = &records.observations[from];
    let last = records.observations.last().ok_or(PortfolioError)?;
    let in_period = |time| time > first.at && time <= last.at;
    let total = |kind, point: &PortfolioPoint| PortfolioMovement {
        kind,
        value: point.equity,
        from: Amount::ZERO,
        to: point.equity,
        entries: vec![
            PortfolioContribution {
                id: "cash".into(),
                kind: C::Cash,
                trade_id: None,
                value: point.cash.unwrap_or_default(),
            },
            PortfolioContribution {
                id: "latent".into(),
                kind: C::OpenPnl,
                trade_id: None,
                value: point.unrealized.unwrap_or_default(),
            },
        ],
    };
    let mut result = vec![total(M::Start, start)];
    let mut level = start.equity;
    for kind in [M::Gains, M::Unrealized, M::Losses, M::Fees] {
        let mut entries = Vec::new();
        for trade in &records.trades {
            let (value, contribution) = match kind {
                M::Gains | M::Losses if during(trade, first.at, last.at) => {
                    let value = gross(trade, trade.exit.as_ref().ok_or(PortfolioError)?.price)?;
                    if (kind == M::Gains && value.units() <= 0)
                        || (kind == M::Losses && value.units() >= 0)
                    {
                        continue;
                    }
                    (value, C::ClosedTrade)
                }
                M::Unrealized => (
                    latent(trade, last)?.checked_sub(latent(trade, first)?)?,
                    if trade.exit.is_some() {
                        C::ReleasedPnl
                    } else {
                        C::ChangedPnl
                    },
                ),
                M::Fees => {
                    let entry = in_period(trade.entry_at);
                    let exit = trade.exit.as_ref().filter(|e| in_period(e.at_ms));
                    let fee = if entry { trade.entry_fee } else { Amount::ZERO }
                        .checked_add(exit.map_or(Amount::ZERO, exit_fee))?;
                    (
                        Amount::ZERO.checked_sub(fee)?,
                        match (entry, exit.is_some()) {
                            (true, true) => C::BothFees,
                            (true, false) => C::EntryFee,
                            _ => C::ExitFee,
                        },
                    )
                }
                _ => continue,
            };
            if value != Amount::ZERO {
                entries.push(PortfolioContribution {
                    id: trade.id.clone(),
                    kind: contribution,
                    trade_id: Some(trade.id.clone()),
                    value,
                });
            }
        }
        let value = Amount::sum(entries.iter().map(|e| e.value))?;
        let next = level.checked_add(value)?;
        result.push(PortfolioMovement {
            kind,
            value,
            from: level,
            to: next,
            entries,
        });
        level = next;
    }
    if level != end.equity {
        return Err(PortfolioError);
    }
    result.push(total(M::End, end));
    Ok(result)
}

/// A portfolio nothing is known of.
pub(super) fn empty(
    source: PortfolioSource,
    prices: PortfolioPrices,
    period: PortfolioPeriod,
    now: Timestamp,
) -> Result<PortfolioSnapshot, PortfolioError> {
    Ok(PortfolioSnapshot {
        source,
        prices,
        currency: PortfolioCurrency::Usd,
        calculation_version: 2,
        observed_at_ms: now,
        available_from_ms: None,
        period,
        current: None,
        curve: Vec::new(),
        previous: None,
        changes: PortfolioChanges {
            equity: None,
            realized: None,
            unrealized: None,
            drawdown: None,
        },
        max_drawdown_pct: None,
        stats: None,
        trades: Vec::new(),
        closed_ids: Vec::new(),
        filtered_ids: Vec::new(),
        filtered_net: Amount::ZERO,
        positions: Vec::new(),
        assets: Vec::new(),
        visible_assets: Vec::new(),
        exposure: exposure(&[], &BTreeSet::new())?,
        movements: Vec::new(),
        insights: PortfolioInsights {
            fees_to_gains_pct: None,
            unrealized_share_pct: None,
            change: Amount::ZERO,
        },
        wallets: None,
    })
}

pub fn calculate(
    records: &PortfolioRecords,
    query: &PortfolioQuery,
    now: Timestamp,
) -> Result<PortfolioSnapshot, PortfolioError> {
    validate(records, now)?;
    if !validate_query(query) {
        return Err(PortfolioError);
    }
    let mut response = empty(records.source, records.prices, query.period, now)?;
    response.available_from_ms = records.observations.first().map(|p| p.at);
    let Some(last) = records.observations.last() else {
        return Ok(response);
    };
    let end_index = records.observations.len() - 1;
    let days = match query.period {
        PortfolioPeriod::Week => 7,
        PortfolioPeriod::Month => 30,
        PortfolioPeriod::All => end_index,
    };
    let from = end_index.saturating_sub(days);
    let points = curve(records, from, end_index)?;
    let start = points.first().ok_or(PortfolioError)?;
    let end = points.last().ok_or(PortfolioError)?;
    let previous = if query.period != PortfolioPeriod::All && end_index >= days * 2 {
        Some(curve(records, end_index - days * 2, end_index - days)?)
    } else {
        None
    };
    let prior = previous.as_ref().and_then(|points| points.last());
    let closed: Vec<_> = records
        .trades
        .iter()
        .filter(|t| during(t, start.at_ms, end.at_ms))
        .collect();
    let stats = statistics(&closed)?;
    let search = query.search.trim().to_lowercase();
    let filtered = closed
        .iter()
        .copied()
        .filter(|t| {
            format!("{} {}", t.asset, t.id)
                .to_lowercase()
                .contains(&search)
                && query.side.is_none_or(|side| t.side == side)
        })
        .map(|t| Ok((t, net(t)?)))
        .collect::<Result<Vec<_>, PortfolioError>>()?;
    let filtered: Vec<_> = filtered
        .into_iter()
        .filter(|(_, result)| match query.outcome {
            PortfolioOutcome::All => true,
            PortfolioOutcome::Wins => result.units() > 0,
            PortfolioOutcome::Losses => result.units() < 0,
        })
        .collect();
    let assets: BTreeSet<_> = last
        .prices
        .keys()
        .map(|id| id.trim_end_matches("-PERP").to_owned())
        .collect();
    response.trades = records
        .trades
        .iter()
        .map(|t| trade_view(t, last))
        .collect::<Result<_, _>>()?;
    response.positions = records
        .trades
        .iter()
        .filter(|t| t.exit.is_none())
        .map(|t| {
            let mark_price = *last
                .prices
                .get(t.instrument.as_str())
                .ok_or(PortfolioError)?;
            Ok(PortfolioPosition {
                trade: trade_view(t, last)?,
                mark_price,
                unrealized: gross(t, mark_price)?,
                notional: notional(mark_price, t.quantity)?,
                leverage: None,
                liquidation_price: None,
            })
        })
        .collect::<Result<_, PortfolioError>>()?;
    for asset in &assets {
        let trades: Vec<_> = closed
            .iter()
            .copied()
            .filter(|t| &t.asset == asset)
            .collect();
        let stats = statistics(&trades)?;
        let values = points
            .iter()
            .map(|point| {
                Amount::sum(
                    trades
                        .iter()
                        .filter(|t| during(t, start.at_ms, point.at_ms))
                        .map(|t| net(t))
                        .collect::<Result<Vec<_>, _>>()?,
                )
            })
            .collect::<Result<Vec<_>, _>>()?;
        let previous_result = if let Some(previous) = &previous {
            let prior_end = previous.last().ok_or(PortfolioError)?.at_ms;
            Some(Amount::sum(
                records
                    .trades
                    .iter()
                    .filter(|t| &t.asset == asset && during(t, previous[0].at_ms, prior_end))
                    .map(net)
                    .collect::<Result<Vec<_>, _>>()?,
            )?)
        } else {
            None
        };
        response.assets.push(PortfolioAssetSeries {
            asset: asset.clone(),
            change_pct: relative_change(stats.realized, previous_result),
            flat: values.windows(2).all(|pair| pair[0] == pair[1]),
            stats,
            values,
        });
    }
    let mut visible: Vec<_> = response
        .assets
        .iter()
        .filter(|asset| asset.stats.count > 0)
        .collect();
    visible.sort_by(|a, b| {
        b.stats
            .count
            .cmp(&a.stats.count)
            .then(a.asset.cmp(&b.asset))
    });
    response.visible_assets = visible
        .into_iter()
        .take(8)
        .map(|a| a.asset.clone())
        .collect();
    response.exposure = exposure(&response.positions, &assets)?;
    response.movements = movements(records, from, start, end)?;
    let value = |kind| {
        response
            .movements
            .iter()
            .find(|m| m.kind == kind)
            .map_or(Amount::ZERO, |m| m.value)
    };
    let gains = value(PortfolioMovementKind::Gains);
    let change = end.equity.checked_sub(start.equity)?;
    response.insights = PortfolioInsights {
        change,
        fees_to_gains_pct: (gains.units() > 0).then(|| {
            value(PortfolioMovementKind::Fees).units().unsigned_abs() as f64 / gains.units() as f64
                * 100.0
        }),
        unrealized_share_pct: (change.units() > 0).then(|| {
            value(PortfolioMovementKind::Unrealized).units() as f64 / change.units() as f64 * 100.0
        }),
    };
    response.changes = PortfolioChanges {
        equity: relative_change(end.equity, Some(start.equity)),
        realized: relative_change(stats.realized, prior.and_then(|p| p.realized)),
        unrealized: end
            .unrealized
            .and_then(|now| relative_change(now, prior.and_then(|p| p.unrealized))),
        drawdown: prior.and_then(|p| Some(end.drawdown_pct? - p.drawdown_pct?)),
    };
    response.max_drawdown_pct = Some(
        points
            .iter()
            .filter_map(|p| p.drawdown_pct)
            .fold(0.0, f64::min),
    );
    response.observed_at_ms = last.at;
    response.current = Some(end.clone());
    response.stats = Some(stats);
    response.closed_ids = closed.iter().map(|t| t.id.clone()).collect();
    response.filtered_ids = filtered.iter().map(|(t, _)| t.id.clone()).collect();
    response.filtered_net = Amount::sum(filtered.iter().map(|(_, n)| *n))?;
    response.curve = points;
    response.previous = previous;
    Ok(response)
}
