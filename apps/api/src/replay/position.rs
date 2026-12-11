//! Historical inventory reconstructed from one bounded page of the owner's recorded executions.
use super::ReplayQuery;
use crate::{
    AppState,
    clock::Timestamp,
    error::ApiError,
    market::DataSource,
    portfolio::PortfolioError,
    store::{AccountId, WalletId},
    wallets::{
        ledger::{Fill, Product, Stream, Trip},
        units::{Fixed, Unreadable},
        venue_refusal,
    },
};
use sha2::{Digest, Sha256};

#[derive(Clone, Copy)]
pub(super) struct Lot {
    pub at: i64,
    pub price: Fixed,
    pub quantity: Fixed,
    pub cost: Fixed,
    pub gross: Fixed,
    pub fees: Fixed,
}

pub(super) struct Seed {
    pub lots: Vec<Lot>,
    pub short: bool,
    pub actual: Fixed,
    pub source: DataSource,
}

impl Seed {
    pub fn at(&self, time: i64) -> Option<&Lot> {
        let end = self.lots.partition_point(|l| l.at <= time);
        end.checked_sub(1).and_then(|index| self.lots.get(index))
    }

    pub fn version(&self, market_version: &str) -> String {
        let mut hash = Sha256::new();
        hash.update(market_version);
        hash.update([u8::from(self.short)]);
        for lot in &self.lots {
            hash.update(lot.at.to_le_bytes());
            for x in [lot.quantity, lot.price, lot.cost, lot.gross, lot.fees] {
                hash.update(x.units().to_le_bytes());
            }
        }
        hex::encode(hash.finalize())
    }
}

pub(super) async fn owned(
    state: &AppState,
    owner: AccountId,
    wallet: WalletId,
    number: u32,
    query: &ReplayQuery,
    end: i64,
    now: Timestamp,
) -> Result<Option<Seed>, ApiError> {
    let services = state.wallets()?;
    let stored = services
        .store
        .ledger(owner, wallet)
        .await?
        .ok_or(ApiError::UnknownWallet)?;
    let read = stored.read().ok_or(ApiError::UnknownReplayTrade)?;
    let trip = read
        .ledger
        .trips
        .iter()
        .find(|t| t.number == number)
        .ok_or(ApiError::UnknownReplayTrade)?;
    let closed = trip.closed.ok_or(ApiError::UnknownReplayTrade)?;
    let Some(opened) = trip.opened else {
        return Ok(None);
    };
    if super::floor(opened.unix_ms()) != query.start_ms
        || trip.market.to_string() != query.instrument.as_str()
    {
        return Err(ApiError::InvalidRequest);
    }
    let Some(actual) = trip.net().map_err(PortfolioError::from)? else {
        return Ok(None);
    };
    if read.ledger.funding.next <= closed || read.ledger.fills.next <= closed {
        return Ok(None);
    }
    let venue = services.venue.as_ref().ok_or(ApiError::VenueUnavailable)?;
    let until =
        Timestamp::from_unix_ms(end.max(opened.unix_ms())).min(closed) + Timestamp::RESOLUTION;
    let page = venue
        .fills(
            &stored.wallet.address,
            Stream {
                from: opened,
                next: opened,
            },
            until,
            now,
        )
        .await
        .map_err(|e| venue_refusal(e, now))?;
    if page.next < until {
        return Ok(None);
    }
    let lots = inventory(trip, &page.events, until > closed).map_err(PortfolioError::from)?;
    Ok(lots.map(|lots| Seed {
        lots,
        short: trip.short,
        actual,
        source: venue.source(&stored.wallet.address),
    }))
}

fn inventory(
    trip: &Trip,
    fills: &[Fill],
    require_close: bool,
) -> Result<Option<Vec<Lot>>, Unreadable> {
    let direction = if trip.short { -1 } else { 1 };
    let mut history: Vec<Lot> = Vec::new();
    let mut finished = false;
    for f in fills
        .iter()
        .filter(|f| f.market == trip.market && f.product == Product::Perpetual)
    {
        let end = f.start.plus(f.size)?;
        if history.is_empty() {
            if Some(f.at) != trip.opened {
                return Ok(None);
            }
            // A reversal opens only the part beyond the old position.
            if f.start.sign() == direction || end.sign() != direction {
                continue;
            }
            let Some(fee) = f.fee else { return Ok(None) };
            let quantity = end.abs()?;
            let close_fee = fee.part(f.start.abs()?, f.size.abs()?)?;
            history.push(Lot {
                at: f.at.unix_ms(),
                price: f.price,
                quantity,
                cost: quantity.times(f.price)?,
                gross: Fixed::ZERO,
                fees: fee.minus(close_fee)?,
            });
            continue;
        }
        if finished {
            // Reusing the same market and millisecond must not select a different trip.
            if Some(f.at) == trip.opened && end.sign() == direction {
                return Ok(None);
            }
            continue;
        }
        let prev = history.last().expect("opening fill exists");
        if f.start.sign() != direction || f.start.abs()? != prev.quantity {
            return Ok(None);
        }
        if end.sign() != direction {
            if Some(f.at) != trip.closed {
                return Ok(None);
            }
            // The simulated exit replaces this flattening or reversing fill.
            finished = true;
            continue;
        }
        let (Some(fee), Some(gross)) = (f.fee, f.gross) else {
            return Ok(None);
        };
        let traded = f.size.abs()?.times(f.price)?;
        let cost = if f.size.sign() == direction {
            prev.cost.plus(traded)?
        } else {
            prev.cost
                .minus(traded.minus(super::signed(gross, trip.short)?)?)?
        };
        history.push(Lot {
            at: f.at.unix_ms(),
            price: f.price,
            quantity: end.abs()?,
            cost,
            gross: prev.gross.plus(gross)?,
            fees: prev.fees.plus(fee)?,
        });
    }
    Ok((!history.is_empty() && (!require_close || finished)).then_some(history))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wallets::{
        ledger::{Holdings, Ledger},
        market::Market,
    };

    #[test]
    fn opens_at_first_fill_and_applies_partial_fills_only_at_their_timestamp() {
        let market = Market::named("SOL-PERP");
        let base = 1_800_000_000_000;
        let at = |delta| Timestamp::from_unix_ms(base + delta);
        let fixed = |n: &str| Fixed::parse(n).unwrap();
        let fill = |minute: i64, start, size, price, gross, fee| Fill {
            at: at(minute * 60_000),
            market: market.clone(),
            product: Product::Perpetual,
            start: fixed(start),
            size: fixed(size),
            price: fixed(price),
            gross: Some(fixed(gross)),
            fee: Some(fixed(fee)),
            liquidated: false,
        };
        let events = [
            fill(0, "0", "2", "100", "0", "0.2"),
            fill(1, "2", "2", "110", "0", "0.22"),
            fill(2, "4", "-1", "125", "20", "0.125"),
            fill(3, "3", "-5", "115", "30", "0.5"),
            fill(4, "-2", "2", "100", "30", "0.2"),
        ];
        let mut ledger = Ledger::open(
            &[],
            Holdings {
                at: at(300_000),
                positions: vec![],
                balances: vec![],
                vaults: None,
                sub_accounts: None,
            },
        );
        for event in &events {
            ledger.fill(event).unwrap();
        }
        let long = &ledger.trips[0];
        let seed = Seed {
            lots: inventory(long, &events, true).unwrap().unwrap(),
            short: false,
            actual: long.net().unwrap().unwrap(),
            source: DataSource::Simulated,
        };
        assert!(seed.at(base - 1).is_none());
        for (delta, qty, cost, gross, fees) in [
            (59_999, "2", "200", "0", "0.2"),
            (60_000, "4", "420", "0", "0.42"),
            (120_000, "3", "315", "20", "0.545"),
            (240_000, "3", "315", "20", "0.545"),
        ] {
            let lot = seed.at(base + delta).unwrap();
            assert_eq!(
                (lot.quantity, lot.cost, lot.gross, lot.fees),
                (fixed(qty), fixed(cost), fixed(gross), fixed(fees))
            );
        }
        assert!(inventory(long, &events[..3], true).unwrap().is_none());
        let short = inventory(&ledger.trips[1], &events[3..], true)
            .unwrap()
            .unwrap();
        assert_eq!(
            (short[0].quantity, short[0].cost, short[0].fees),
            (fixed("2"), fixed("230"), fixed("0.2"))
        );
    }
}
