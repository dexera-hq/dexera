//! Reconstructible account simulation over real prices. Positions are simulated; their prices
//! are the configured market's (Hyperliquid's perpetuals, or the market mock offline).
//!
//! A six-hour slot identifies an execution forever. Its price is the open of the 1 hour candle
//! it happens in, so an execution never changes once its hour has opened. Daily marks use the
//! same rule, except the latest, which is the live price. The account is opened with
//! `OPENING_CASH` at 00:00 UTC, `REPLAY_DAYS` before each day, and replayed to now: every read in
//! a UTC day agrees, and the replay stays inside the prices `DemoPrices` keeps. Only a bounded
//! rolling history is returned. Nothing is stored.
//!
//! Without real prices for the whole replay, the account is priced by the market mock instead
//! and the records say so (`PortfolioPrices`).

use std::{collections::BTreeMap, sync::Arc, time::Duration};

use async_trait::async_trait;

use super::{
    hash,
    market::{LISTED_AT_SECONDS, perpetual_price},
    prices::{ASSETS, DemoPrices, FRESH, HourlyPrices, Quote, perpetual},
    seed,
};
use crate::{
    clock::Timestamp,
    market::{DataSource, InstrumentId},
    portfolio::{
        MarkObservation, PortfolioData, PortfolioError, PortfolioExit, PortfolioPrices,
        PortfolioRecords, PortfolioSide, PortfolioSource, TradeRecord,
        amount::{
            PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity,
            notional,
        },
        calculate::gross,
    },
    store::AccountId,
};

const DAY_MS: i64 = 86_400_000;
const SLOT_MS: i64 = 6 * 60 * 60 * 1000;
/// Slots are numbered from here, so trade ids stay the same across replays.
const START_MS: i64 = LISTED_AT_SECONDS * 1000;
const HISTORY_DAYS: i64 = 60;
/// The account is opened this many days before the start of the current UTC day: the history
/// plus the longest holding, rounded up.
const REPLAY_DAYS: i64 = HISTORY_DAYS + 2;
const MAX_HOLDING_SLOTS: i64 = 8;
/// $25,000.00.
const OPENING_CASH: i64 = 2_500_000;
// Bound responses: 65,536 slots cover over 44 years from 2024.
const MAX_SLOTS: i64 = 65_536;

pub struct MockPortfolio {
    prices: Arc<DemoPrices>,
}

impl MockPortfolio {
    pub fn new(prices: Arc<DemoPrices>) -> Self {
        Self { prices }
    }
}

/// A market price as an exact portfolio price, normalized once at this boundary.
fn exact(price: f64) -> Result<Price, PortfolioError> {
    if !price.is_finite() || price <= 0.0 {
        return Err(PortfolioError);
    }
    let units = format!("{price:.8}")
        .replace('.', "")
        .parse()
        .map_err(|_| PortfolioError)?;
    Price::new(units)
}

/// The prices one read uses.
enum Book {
    /// The market's hourly opens, with live or last known marks for now.
    Market {
        hourly: HourlyPrices,
        marks: BTreeMap<&'static str, f64>,
    },
    /// The market mock's perpetual ticks, when the market could not be read.
    Simulated,
}

impl Book {
    fn price(&self, asset: &str, instrument: &InstrumentId, at_ms: i64) -> Option<f64> {
        match self {
            Self::Market { hourly, .. } => hourly.assets.get(asset)?.at(at_ms),
            Self::Simulated => perpetual_price(instrument, at_ms.div_euclid(1000)),
        }
    }

    fn mark(&self, asset: &str, instrument: &InstrumentId, now_ms: i64) -> Option<f64> {
        match self {
            Self::Market { marks, .. } => marks.get(asset).copied(),
            Self::Simulated => perpetual_price(instrument, now_ms.div_euclid(1000)),
        }
    }
}

fn trade(
    book: &Book,
    account: u64,
    slot: i64,
    now: Timestamp,
) -> Result<TradeRecord, PortfolioError> {
    let asset = ASSETS[(hash(account, slot) % ASSETS.len() as u64) as usize];
    let instrument = perpetual(asset).ok_or(PortfolioError)?;
    let price = |at: Timestamp| {
        book.price(asset, &instrument, at.unix_ms())
            .ok_or(PortfolioError)
            .and_then(exact)
    };
    let entry_at = Timestamp::from_unix_ms(START_MS + slot * SLOT_MS);
    let entry_price = price(entry_at)?;
    let target_cents = 50_000 + (hash(account ^ 1, slot) % 150_000) as i64;
    let quantity = Quantity::new(
        i64::try_from(
            i128::from(target_cents) * 1_000_000_000_000_i128 / i128::from(entry_price.units()),
        )
        .map_err(|_| PortfolioError)?,
    )?;
    let entry_notional = notional(entry_price, quantity)?;
    let fee = |notional: Amount| Amount::new((notional.units() * 3 + 5_000) / 10_000);
    let exit_at = entry_at
        + Duration::from_millis(
            ((1 + hash(account ^ 2, slot) % MAX_HOLDING_SLOTS as u64) as i64 * SLOT_MS) as u64,
        );
    let exit = if exit_at <= now {
        let exit_price = price(exit_at)?;
        Some(PortfolioExit {
            at_ms: exit_at,
            price: exit_price,
            fee: Some(fee(notional(exit_price, quantity)?)?),
        })
    } else {
        None
    };
    Ok(TradeRecord {
        id: format!("sim-{account:016x}-{slot}"),
        asset: asset.into(),
        instrument,
        side: if hash(account ^ 3, slot).is_multiple_of(2) {
            PortfolioSide::Long
        } else {
            PortfolioSide::Short
        },
        quantity,
        entry_at,
        entry_price,
        entry_fee: fee(entry_notional)?,
        exit,
        note: String::new(),
    })
}

/// When the account opens for a read at `now`: 00:00 UTC, `REPLAY_DAYS` before now's day, and
/// never before slot zero.
fn opened_at(now: Timestamp) -> i64 {
    (now.unix_ms().div_euclid(DAY_MS) * DAY_MS - REPLAY_DAYS * DAY_MS).max(START_MS)
}

fn records(
    book: &Book,
    account: u64,
    now: Timestamp,
    prices: PortfolioPrices,
) -> Result<PortfolioRecords, PortfolioError> {
    let last_slot = (now.unix_ms() - START_MS) / SLOT_MS;
    if last_slot >= MAX_SLOTS {
        return Err(PortfolioError);
    }
    let opened = opened_at(now);
    let days = HISTORY_DAYS.min((now.unix_ms() - START_MS) / DAY_MS);
    let first = Timestamp::from_unix_ms(now.unix_ms() - days * DAY_MS);
    let mut cash = Amount::new(OPENING_CASH)?;
    let mut trades = Vec::new();
    for slot in (opened - START_MS).div_euclid(SLOT_MS)..=last_slot {
        let record = trade(book, account, slot, now)?;
        if record.entry_at <= first {
            cash = cash.checked_sub(record.entry_fee)?;
        }
        if let Some(exit) = &record.exit
            && exit.at_ms <= first
        {
            cash = cash
                .checked_add(gross(&record, exit.price)?)?
                .checked_sub(exit.fee.unwrap_or_default())?;
        } else {
            trades.push(record);
        }
    }
    let observations = (0..=days)
        .map(|day| {
            let at = Timestamp::from_unix_ms(first.unix_ms() + day * DAY_MS);
            let prices = ASSETS
                .iter()
                .map(|asset| {
                    let id = perpetual(asset).ok_or(PortfolioError)?;
                    let price = if day == days {
                        book.mark(asset, &id, at.unix_ms())
                    } else {
                        book.price(asset, &id, at.unix_ms())
                    };
                    Ok((id.to_string(), exact(price.ok_or(PortfolioError)?)?))
                })
                .collect::<Result<BTreeMap<_, _>, PortfolioError>>()?;
            Ok(MarkObservation { at, prices })
        })
        .collect::<Result<Vec<_>, PortfolioError>>()?;
    Ok(PortfolioRecords {
        source: PortfolioSource::Simulated,
        prices,
        opening_cash: cash,
        observations,
        trades,
    })
}

/// The latest mark of each asset and whether it is fresh: the live quote while it is under a
/// minute old, otherwise the newer of the last quote and the last hourly close.
fn marks(
    hourly: &HourlyPrices,
    live: &std::collections::HashMap<&'static str, Quote>,
    now: Timestamp,
) -> (BTreeMap<&'static str, f64>, Option<Timestamp>, bool) {
    let mut marks = BTreeMap::new();
    let mut oldest: Option<Timestamp> = None;
    let mut stale = false;
    for asset in ASSETS {
        let quote = live
            .get(asset)
            .map(|quote| (quote.price.last, quote.read_at));
        let close = hourly.assets.get(asset).and_then(|hourly| hourly.latest());
        // The quote wins a tie: `max_by_key` keeps the last of equal keys.
        let Some((price, read_at)) = [close, quote]
            .into_iter()
            .flatten()
            .max_by_key(|(_, read_at)| *read_at)
        else {
            continue;
        };
        if quote.is_none_or(|(_, at)| at != read_at) || read_at + FRESH < now {
            stale = true;
        }
        oldest = Some(oldest.map_or(read_at, |oldest| oldest.min(read_at)));
        marks.insert(asset, price);
    }
    (marks, oldest, stale)
}

/// The demo moves this often.
const UPDATE_MS: i64 = 5_000;

#[async_trait]
impl PortfolioData for MockPortfolio {
    async fn records(
        &self,
        owner: AccountId,
        at: Timestamp,
    ) -> Result<PortfolioRecords, PortfolioError> {
        let now = Timestamp::from_unix_ms(at.unix_ms().div_euclid(UPDATE_MS) * UPDATE_MS);
        if now.unix_ms() < START_MS {
            return Err(PortfolioError);
        }
        // The owner comes from authentication; the account is derived from it alone.
        let account = seed(&owner.to_string());
        // Executions need prices up to the latest slot; marks come from the live quotes.
        let latest_slot = START_MS + (now.unix_ms() - START_MS) / SLOT_MS * SLOT_MS;
        let opened = Timestamp::from_unix_ms(opened_at(now));
        let (hourly, live) = futures_util::future::join(
            self.prices
                .hourly(opened, Timestamp::from_unix_ms(latest_slot), now),
            self.prices.live(now),
        )
        .await;
        let source = self.prices.source().unwrap_or(DataSource::Simulated);
        let (marks, as_of, stale_marks) = marks(&hourly, &live, now);
        if hourly.assets.len() == ASSETS.len() && marks.len() == ASSETS.len() {
            let prices = PortfolioPrices {
                source,
                as_of_ms: as_of.unwrap_or(now),
                stale: hourly.stale || stale_marks,
            };
            let book = Book::Market { hourly, marks };
            match records(&book, account, now, prices) {
                Ok(records) => return Ok(records),
                // A market listed after the account opened has no early prices.
                Err(_) => tracing::warn!("demo_portfolio_prices_incomplete"),
            }
        }
        if source != DataSource::Simulated {
            tracing::warn!("demo_portfolio_simulated_prices");
        }
        let prices = PortfolioPrices {
            source: DataSource::Simulated,
            as_of_ms: now,
            // Simulated prices stand in for a market that could not be read.
            stale: source != DataSource::Simulated,
        };
        records(&Book::Simulated, account, now, prices)
    }
}

#[cfg(test)]
mod tests;
