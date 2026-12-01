//! Account evidence. Portfolio, positions and completed trades use the Rust portfolio read
//! model. Only open orders still use the separate hourly account simulation.

use super::{
    format::{money, price},
    seed, unit,
};
use crate::{
    assistant::AssistantAttachment,
    clock::Timestamp,
    market::Instrument,
    portfolio::{PortfolioSnapshot, amount::PortfolioAmount},
    store::AccountId,
};

const HOUR_MS: i64 = 60 * 60 * 1000;

pub fn subject(kind: AssistantAttachment) -> &'static str {
    match kind {
        AssistantAttachment::LatestTrade => "your latest trade",
        AssistantAttachment::OpenPositions => "your open positions",
        AssistantAttachment::OpenOrders => "your open orders",
        AssistantAttachment::Portfolio => "your portfolio",
    }
}

pub struct Attached {
    pub kind: AssistantAttachment,
    pub title: String,
    pub summary: String,
    pub sentence: String,
    pub observed_at: Timestamp,
}

pub fn anchor_time(now: Timestamp) -> Timestamp {
    Timestamp::from_unix_ms(now.unix_ms().div_euclid(HOUR_MS) * HOUR_MS)
}

fn amount(value: PortfolioAmount, signed: bool) -> String {
    money(value.units() as f64 / 100.0, signed)
}

/// Unknown is not zero.
fn known(value: Option<PortfolioAmount>, signed: bool) -> String {
    value.map_or_else(|| "unknown".to_owned(), |value| amount(value, signed))
}

/// What stands in for account data while no simulated wallet is connected.
pub fn unconnected(kind: AssistantAttachment, now: Timestamp) -> Attached {
    let subject = subject(kind);
    Attached {
        kind,
        title: format!("Y{}", &subject[1..]),
        summary: "No demo wallet connected".to_owned(),
        sentence: format!(
            "Connect a demo wallet to let me read {subject}; I never read a real one"
        ),
        observed_at: now,
    }
}

/// Formatting of already calculated account evidence; never a second accounting model.
pub fn portfolio(snapshot: &PortfolioSnapshot, kind: AssistantAttachment) -> Attached {
    let (title, summary, sentence) = match kind {
        AssistantAttachment::Portfolio => {
            let sentence = snapshot.current.as_ref().map_or_else(
                || "Your portfolio has no records yet".to_owned(),
                |point| {
                    format!(
                        "Your portfolio equity is {}, with {} P&L over 30 days",
                        amount(point.equity, false),
                        known(point.pnl, true)
                    )
                },
            );
            ("Your portfolio".to_owned(), sentence.clone(), sentence)
        }
        AssistantAttachment::OpenPositions => {
            let positions: Vec<_> = snapshot
                .positions
                .iter()
                .map(|p| {
                    format!(
                        "{} {} {} from {}, unrealized P&L {}",
                        p.trade.side.as_str(),
                        p.trade.quantity.decimal(),
                        p.trade.asset,
                        p.trade
                            .entry_price
                            .map_or_else(|| "an unknown price".to_owned(), |price| price.decimal()),
                        amount(p.unrealized, true)
                    )
                })
                .collect();
            let sentence = if positions.is_empty() {
                "You have no open positions".to_owned()
            } else {
                format!("Your open positions: {}", positions.join("; "))
            };
            (
                "Your open positions".to_owned(),
                format!("{} open positions", positions.len()),
                sentence,
            )
        }
        AssistantAttachment::LatestTrade => {
            let latest = snapshot
                .trades
                .iter()
                .filter(|t| t.exit.is_some())
                .max_by_key(|t| t.exit.as_ref().map(|e| e.at_ms));
            let sentence = latest.map_or_else(|| "You have no closed trades in the available history".to_owned(), |t| format!("Your latest trade {} closed a {} {} position for a net result of {} after {} in fees", t.id, t.side.as_str(), t.asset, known(t.net_pnl, true), known(t.fees, false)));
            ("Your latest trade".to_owned(), sentence.clone(), sentence)
        }
        AssistantAttachment::OpenOrders => unreachable!("orders use their own mock"),
    };
    Attached {
        kind,
        title,
        summary,
        sentence,
        observed_at: snapshot.observed_at_ms,
    }
}

pub fn order(
    account: AccountId,
    instrument: &Instrument,
    anchor: f64,
    last: f64,
    now: Timestamp,
) -> Attached {
    let seed = seed(&account.to_string()) ^ seed(instrument.id.as_str());
    Book {
        instrument,
        anchor,
        last,
    }
    .order(seed, now.unix_ms().div_euclid(HOUR_MS), now)
}

struct Book<'a> {
    instrument: &'a Instrument,
    anchor: f64,
    last: f64,
}
impl Book<'_> {
    fn price(&self, value: f64) -> String {
        price(value, self.instrument.price_decimals)
    }

    /// A size in the base asset, with fewer decimals for cheaper assets.
    fn size(&self, notional: f64, at: f64) -> String {
        let decimals = if at >= 1_000.0 {
            4
        } else if at >= 10.0 {
            2
        } else {
            0
        };
        format!("{:.*} {}", decimals, notional / at, self.instrument.base)
    }

    fn order(&self, seed: u64, hour: i64, now: Timestamp) -> Attached {
        let buy = unit(seed, 8) < 0.5;
        let distance = 0.01 + unit(seed, hour * 8 + 9) * 0.05;
        let at = self.anchor * if buy { 1.0 - distance } else { 1.0 + distance };
        let gap = at / self.last - 1.0;
        let size = self.size(300.0 + unit(seed, 10) * 3_000.0, at);
        let side = if buy { "buy" } else { "sell" };
        Attached {
            title: format!("Your open {} orders", self.instrument.id),
            kind: AssistantAttachment::OpenOrders,
            summary: format!("Limit {side} {size} at {}", self.price(at)),
            sentence: format!(
                "Your open limit order would {side} {size} at {}, {:.2}% {} the last price",
                self.price(at),
                gap.abs() * 100.0,
                if gap < 0.0 { "below" } else { "above" }
            ),
            observed_at: now,
        }
    }
}
