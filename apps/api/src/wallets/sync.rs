//! Reading a wallet's history, a step a request: each reads what the venue says now and at most one
//! full page of history, adds it to the ledger and writes one row. A step that fails changes
//! nothing, so the next one goes on from the same place.

use super::{
    ledger::{Ledger, Stream},
    ownership::WalletAddress,
    units::Unreadable,
    venue::{Page, VenueError, WalletVenue},
};
use crate::clock::Timestamp;

/// A wallet read this recently is not read again: nothing new would be worth the requests.
pub const FRESH: std::time::Duration = std::time::Duration::from_secs(15);

/// Whether a step would do anything.
pub fn due(ledger: Option<&Ledger>, now: Timestamp) -> bool {
    ledger.is_none_or(|ledger| !ledger.caught_up() || ledger.holdings.at.until(now) >= FRESH)
}

/// Adds a page and moves its stream on. True when there may be more.
fn add<T>(
    ledger: &mut Ledger,
    page: &Page<T>,
    stream: impl Fn(&mut Ledger) -> &mut Stream,
    fold: impl Fn(&mut Ledger, &T) -> Result<(), Unreadable>,
) -> Result<bool, VenueError> {
    for (venue, dollars) in &page.venues {
        *ledger.venues.entry(venue.clone()).or_insert(true) &= *dollars;
    }
    for event in &page.events {
        fold(ledger, event)?;
    }
    let target = ledger.target();
    let stream = stream(ledger);
    stream.next = page.next;
    Ok(stream.next < target)
}

/// One step. `None` is a wallet read for the first time.
pub async fn step(
    venue: &dyn WalletVenue,
    ledger: Option<Ledger>,
    address: &WalletAddress,
    now: Timestamp,
) -> Result<Ledger, VenueError> {
    let mut ledger = match ledger {
        Some(mut ledger) if ledger.caught_up() => {
            let venues: Vec<&str> = ledger.venues.keys().map(String::as_str).collect();
            let snapshot = venue.snapshot(address, &venues, now).await?;
            ledger.observe(&snapshot.points, snapshot.holdings);
            ledger
        }
        Some(ledger) => ledger,
        None => {
            let snapshot = venue.snapshot(address, &[], now).await?;
            // Every address has a history at the venue, of zeros when it never traded.
            Ledger::open(&snapshot.points, snapshot.holdings).ok_or(VenueError::Unavailable)?
        }
    };
    let until = ledger.target();
    // In this order: funding is attributed to trades, which the fills decide.
    if ledger.fills.next < until {
        let page = venue.fills(address, ledger.fills, until, now).await?;
        if add(&mut ledger, &page, |ledger| &mut ledger.fills, Ledger::fill)? {
            return Ok(ledger);
        }
    }
    if ledger.funding.next < until {
        let page = venue.funding(address, ledger.funding, until, now).await?;
        if add(
            &mut ledger,
            &page,
            |ledger| &mut ledger.funding,
            Ledger::funding,
        )? {
            return Ok(ledger);
        }
    }
    if ledger.flows.next < until {
        let page = venue.flows(address, ledger.flows, until, now).await?;
        if add(&mut ledger, &page, |ledger| &mut ledger.flows, Ledger::flow)? {
            return Ok(ledger);
        }
    }
    ledger.finish();
    Ok(ledger)
}
