//! Reconstructible account simulation. A six-hour slot identifies an execution forever;
//! prices are the terminal's perpetual ticks. Only a bounded rolling history is returned.
//! A small optional prefix cache accelerates opening-cash reconstruction; losing it changes
//! no result. It holds no authority or persistent state and is capped at 32 account seeds.

use std::{
    collections::{BTreeMap, HashMap},
    sync::Mutex,
};

use async_trait::async_trait;

use super::{
    hash,
    market::{LISTED_AT_SECONDS, perpetual_price},
    seed,
};
use crate::{
    clock::Timestamp,
    market::{InstrumentId, InstrumentKind},
    portfolio::{
        MarkObservation, PortfolioData, PortfolioError, PortfolioExit, PortfolioRecords,
        PortfolioSide, PortfolioSource, TradeRecord, UPDATE_MS,
        amount::{
            PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity,
            notional,
        },
        calculate::{gross, net},
    },
    store::AccountId,
};

const DAY_MS: i64 = 86_400_000;
const SLOT_MS: i64 = 6 * 60 * 60 * 1000;
const START_MS: i64 = LISTED_AT_SECONDS * 1000;
const HISTORY_DAYS: i64 = 60;
const MAX_HOLDING_SLOTS: i64 = 8;
// Bound cold reconstruction as well as responses. 65,536 slots cover over 44 years from
// the market's 2024 inception; a real provider replaces this development simulation.
const MAX_SLOTS: i64 = 65_536;
const ASSETS: [&str; 10] = [
    "BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "LINK", "AVAX", "SUI", "ARB",
];

#[derive(Default)]
pub struct MockPortfolio {
    prefixes: Mutex<HashMap<u64, (i64, Amount)>>,
}

fn price(instrument: &InstrumentId, at: Timestamp) -> Result<Price, PortfolioError> {
    let price = perpetual_price(instrument, at.unix_ms().div_euclid(1000)).ok_or(PortfolioError)?;
    // The market's display float is normalized once, at this mock adapter boundary.
    let units = format!("{price:.8}")
        .replace('.', "")
        .parse()
        .map_err(|_| PortfolioError)?;
    Price::new(units)
}

fn trade(account: u64, slot: i64, now: Timestamp) -> Result<TradeRecord, PortfolioError> {
    let asset = ASSETS[(hash(account, slot) % ASSETS.len() as u64) as usize];
    let instrument =
        InstrumentId::of(asset, "USDC", InstrumentKind::Perpetual).ok_or(PortfolioError)?;
    let entry_at = Timestamp::from_unix_ms(START_MS + slot * SLOT_MS);
    let entry_price = price(&instrument, entry_at)?;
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
        + std::time::Duration::from_millis(
            ((1 + hash(account ^ 2, slot) % MAX_HOLDING_SLOTS as u64) as i64 * SLOT_MS) as u64,
        );
    let exit = if exit_at <= now {
        let exit_price = price(&instrument, exit_at)?;
        Some(PortfolioExit {
            at_ms: exit_at,
            price: exit_price,
            fee: fee(notional(exit_price, quantity)?)?,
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

impl MockPortfolio {
    fn opening_prefix(
        &self,
        account: u64,
        before: i64,
        now: Timestamp,
    ) -> Result<Amount, PortfolioError> {
        let mut cache = self.prefixes.lock().map_err(|_| PortfolioError)?;
        let (mut slot, mut cash) = cache
            .get(&account)
            .copied()
            .filter(|(slot, _)| *slot <= before)
            .unwrap_or((0, Amount::new(2_500_000)?));
        while slot < before {
            let record = trade(account, slot, now)?;
            if record.exit.is_none() {
                return Err(PortfolioError);
            }
            cash = cash.checked_add(net(&record)?)?;
            slot += 1;
        }
        if cache.len() >= 32 && !cache.contains_key(&account) {
            cache.clear();
        }
        cache.insert(account, (slot, cash));
        Ok(cash)
    }
}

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
        let last_slot = (now.unix_ms() - START_MS) / SLOT_MS;
        if last_slot >= MAX_SLOTS {
            return Err(PortfolioError);
        }
        let days = HISTORY_DAYS.min((now.unix_ms() - START_MS) / DAY_MS);
        let first = Timestamp::from_unix_ms(now.unix_ms() - days * DAY_MS);
        let account = seed(&owner.to_string());
        let first_slot = ((first.unix_ms() - START_MS) / SLOT_MS - MAX_HOLDING_SLOTS).max(0);
        let mut cash = self.opening_prefix(account, first_slot, first)?;
        let mut trades = Vec::new();
        for slot in first_slot..=last_slot {
            let record = trade(account, slot, now)?;
            if record.entry_at <= first {
                cash = cash.checked_sub(record.entry_fee)?;
            }
            if let Some(exit) = &record.exit
                && exit.at_ms <= first
            {
                cash = cash
                    .checked_add(gross(&record, exit.price)?)?
                    .checked_sub(exit.fee)?;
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
                        let id = InstrumentId::of(asset, "USDC", InstrumentKind::Perpetual)
                            .ok_or(PortfolioError)?;
                        Ok((id.to_string(), price(&id, at)?))
                    })
                    .collect::<Result<BTreeMap<_, _>, PortfolioError>>()?;
                Ok(MarkObservation { at, prices })
            })
            .collect::<Result<Vec<_>, PortfolioError>>()?;
        Ok(PortfolioRecords {
            source: PortfolioSource::Simulated,
            opening_cash: cash,
            observations,
            trades,
        })
    }
}
