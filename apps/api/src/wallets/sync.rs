//! Reading a wallet's history, a step a request: each reads what the venue says now and at most one
//! full page of history, adds it to the ledger and writes one row. A step that fails changes
//! nothing, so the next one goes on from the same place.

use super::{
    ledger::Ledger,
    ownership::WalletAddress,
    venue::{VenueError, WalletVenue},
};
use crate::clock::Timestamp;

/// A wallet read this recently is not read again: nothing new would be worth the requests.
pub const FRESH: std::time::Duration = std::time::Duration::from_secs(15);

/// Whether a step would do anything.
pub fn due(ledger: Option<&Ledger>, now: Timestamp) -> bool {
    ledger.is_none_or(|ledger| !ledger.caught_up() || ledger.holdings.at.until(now) >= FRESH)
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
    // Reads one page of a stream that is behind, and stops there while it may have more.
    macro_rules! page {
        ($stream:ident, $fold:ident) => {
            if ledger.$stream.next < until {
                let page = venue.$stream(address, ledger.$stream, until, now).await?;
                for (venue, dollars) in page.venues {
                    *ledger.venues.entry(venue).or_insert(true) &= dollars;
                }
                for event in &page.events {
                    ledger.$fold(event)?;
                }
                ledger.$stream.next = page.next;
                if page.next < until {
                    return Ok(ledger);
                }
            }
        };
    }
    // In this order: funding is attributed to trades, which the fills decide.
    page!(fills, fill);
    page!(funding, funding);
    page!(flows, flow);
    ledger.finish();
    Ok(ledger)
}
