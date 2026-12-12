//! Historical inventory reconstructed from one bounded page of the owner's recorded executions.
use super::{ReplayNextTrade, ReplayQuery};
use crate::{
    AppState,
    clock::Timestamp,
    error::ApiError,
    market::{DataSource, InstrumentId, InstrumentKind},
    portfolio::PortfolioError,
    store::{AccountId, WalletId},
    wallets::{
        ledger::{Fill, Ledger, Product, Stream, Trip},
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
) -> Result<(Option<Seed>, Option<ReplayNextTrade>), ApiError> {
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
    if trip.market.to_string() != query.instrument.as_str()
        || trip
            .opened
            .is_some_and(|opened| super::floor(opened.unix_ms()) != query.start_ms)
    {
        return Err(ApiError::InvalidRequest);
    }
    let next = || next_trade(read.ledger, trip);
    let (Some(opened), Some(actual)) = (trip.opened, trip.net().map_err(PortfolioError::from)?)
    else {
        return Ok((None, next()));
    };
    if read.ledger.funding.next <= closed || read.ledger.fills.next <= closed {
        return Ok((None, next()));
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
        return Ok((None, next()));
    }
    let lots = inventory(trip, &page.events, until > closed).map_err(PortfolioError::from)?;
    let seed = lots.map(|lots| Seed {
        lots,
        short: trip.short,
        actual,
        source: venue.source(&stored.wallet.address),
    });
    let successor = if query.step == 0 || query.exit == 1 || seed.is_none() {
        next()
    } else {
        None
    };
    Ok((seed, successor))
}

/// Portfolio orders by descending close, then by the text of the trade ID. Within
/// one wallet the prefix is constant. Keep one candidate across all history pages.
fn next_trade(ledger: &Ledger, current: &Trip) -> Option<ReplayNextTrade> {
    let settled_until = ledger.funding.next.min(ledger.fills.next);
    let precedes = |a: &Trip, b: &Trip| {
        a.closed > b.closed || (a.closed == b.closed && a.number.to_string() < b.number.to_string())
    };
    let mut best: Option<(&Trip, InstrumentId)> = None;
    for trip in &ledger.trips {
        if !trip.whole()
            || trip.closed.is_none_or(|at| at >= settled_until)
            || !precedes(current, trip)
            || best
                .as_ref()
                .is_some_and(|(candidate, _)| !precedes(trip, candidate))
        {
            continue;
        }
        if let Some(instrument) = InstrumentId::parse(&trip.market.to_string())
            && instrument.kind() == InstrumentKind::Perpetual
        {
            best = Some((trip, instrument));
        }
    }
    let (trip, instrument) = best?;
    Some(ReplayNextTrade {
        number: trip.number,
        instrument,
        opened_at_ms: trip.opened?.unix_ms(),
        short: trip.short,
    })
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
    use crate::wallets::{ledger::Holdings, market::Market};

    #[test]
    fn same_close_uses_portfolio_id_order_and_skips_incomplete_trades() {
        let at = Timestamp::from_unix_ms;
        let mut ledger = Ledger::open(
            &[],
            Holdings {
                at: at(900),
                positions: vec![],
                balances: vec![],
                vaults: None,
                sub_accounts: None,
            },
        );
        ledger.funding.next = at(800);
        ledger.fills.next = at(800);
        let trade = |number, closed| Trip {
            number,
            market: Market::named("SOL-PERP"),
            short: false,
            opened: Some(at(1)),
            closed: Some(at(closed)),
            entered: Fixed::ZERO,
            entry_value: Fixed::ZERO,
            exited: Fixed::ZERO,
            exit_value: Fixed::ZERO,
            fees: Fixed::ZERO,
            gross: Fixed::ZERO,
            funding: Fixed::ZERO,
            liquidated: false,
            unknown: false,
        };
        ledger.trips = vec![
            trade(2, 400),
            trade(1, 400),
            trade(10, 400),
            Trip {
                opened: None,
                ..trade(3, 399)
            },
            Trip {
                unknown: true,
                ..trade(4, 390)
            },
            Trip {
                market: Market::named("xyz:TSLA-PERP"),
                ..trade(5, 380)
            },
            trade(6, 370),
        ];
        let after = |index: usize| next_trade(&ledger, &ledger.trips[index]).map(|t| t.number);
        assert_eq!(after(1), Some(10));
        assert_eq!(after(2), Some(2));
        assert_eq!(after(0), Some(6));
        assert_eq!(after(6), None);
    }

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
