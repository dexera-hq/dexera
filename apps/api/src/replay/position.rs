//! A read-only position at the decision instant. Only the authenticated wallet lookup can seed it.
use super::ReplayQuery;
use crate::{
    AppState,
    clock::Timestamp,
    error::ApiError,
    portfolio::PortfolioError,
    store::{AccountId, WalletId},
    wallets::{
        ledger::{ExitBasis, Fill, Product, Stream, Trip},
        units::{Fixed, Unreadable},
        venue_refusal,
    },
};

use sha2::{Digest, Sha256};

pub(super) struct Seed {
    pub basis: ExitBasis,
    pub short: bool,
    pub funding: Fixed,
    pub actual: Fixed,
    pub at: i64,
}

impl Seed {
    /// A resync may revise the starting position while a session is open. Pin only the
    /// information available at the decision instant, excluding the actual outcome.
    pub fn version(&self, market_version: &str) -> String {
        let mut hash = Sha256::new();
        hash.update(market_version);
        hash.update(self.at.to_le_bytes());
        hash.update([u8::from(self.short)]);
        for amount in [
            self.basis.quantity,
            self.basis.cost,
            self.basis.gross,
            self.basis.fees,
            self.funding,
        ] {
            hash.update(amount.units().to_le_bytes());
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
    let at = trip.closed.ok_or(ApiError::UnknownReplayTrade)?;
    if trip.market.to_string() != query.instrument.as_str()
        || super::floor(at.unix_ms()) != query.start_ms
    {
        return Err(ApiError::InvalidRequest);
    }
    let Some(actual) = trip.net().map_err(PortfolioError::from)? else {
        return Ok(None);
    };
    if read.ledger.funding.next <= at || read.ledger.fills.next <= at {
        return Ok(None);
    }
    let basis = match trip.before_exit {
        Some(basis) => basis,
        None => {
            // Legacy ledgers do not identify the closing fill. Read this millisecond only.
            let stream = Stream { from: at, next: at };
            let until = at + Timestamp::RESOLUTION;
            let page = services
                .venue
                .as_ref()
                .ok_or(ApiError::VenueUnavailable)?
                .fills(&stored.wallet.address, stream, until, now)
                .await
                .map_err(|e| venue_refusal(e, now))?;
            if page.next < until {
                return Ok(None);
            }
            let mut matches = page.events.iter().filter(|f| {
                f.product == Product::Perpetual
                    && f.market == trip.market
                    && f.at == at
                    && f.start.sign() == if trip.short { -1 } else { 1 }
                    && f.size.sign() == -f.start.sign()
                    && f.size.units().unsigned_abs() >= f.start.units().unsigned_abs()
            });
            let Some(fill) = matches.next() else {
                return Ok(None);
            };
            if matches.next().is_some() {
                return Ok(None);
            }
            let Some(basis) = legacy_basis(trip, fill).map_err(PortfolioError::from)? else {
                return Ok(None);
            };
            basis
        }
    };
    Ok(Some(Seed {
        basis,
        short: trip.short,
        funding: trip.funding,
        actual,
        at: at.unix_ms(),
    }))
}

fn legacy_basis(trip: &Trip, fill: &Fill) -> Result<Option<ExitBasis>, Unreadable> {
    let (Some(gross), Some(fee)) = (fill.gross, fill.fee) else {
        return Ok(None);
    };
    let quantity = fill.start.abs()?;
    let proceeds = quantity.times(fill.price)?;
    Ok(Some(trip.exit_basis(
        quantity,
        trip.exit_value.minus(proceeds)?,
        trip.gross.minus(gross)?,
        trip.fees.minus(fee.part(quantity, fill.size.abs()?)?)?,
    )?))
}
