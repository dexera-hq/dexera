//! Simulated account data, read by the mock assistant for attachments.
//!
//! Dexera has no trading or portfolio service yet, so there is no account port: the mock
//! assistant derives a latest trade, an open position, an open order and a portfolio from the
//! account, the instrument and the hour. Prices sit around `anchor`, the close of the last
//! completed hour (see `anchor_time`), so trades and entries hold still within an hour and
//! follow-up questions see the same account; only results measured at the live price move.
//! A real assistant will read the account service once it exists.

use std::time::Duration;

use super::{
    format::{capitalized, money, price},
    market::QUOTE,
    seed, signed, unit,
};
use crate::{
    assistant::AssistantAttachment, clock::Timestamp, market::Instrument, store::AccountId,
};

const HOUR_MS: i64 = 60 * 60 * 1000;

/// How the assistant refers to the person's data: "your latest trade".
pub fn subject(kind: AssistantAttachment) -> &'static str {
    match kind {
        AssistantAttachment::LatestTrade => "your latest trade",
        AssistantAttachment::OpenPositions => "your open positions",
        AssistantAttachment::OpenOrders => "your open orders",
        AssistantAttachment::Portfolio => "your portfolio",
    }
}

/// One attachment as the assistant uses it.
pub struct Attached {
    pub kind: AssistantAttachment,
    /// What the evidence is, for the citation.
    pub title: String,
    /// The tool call's result.
    pub summary: String,
    /// A sentence for the reply, without its citation marker or final period.
    pub sentence: String,
    pub observed_at: Timestamp,
}

/// The start of the current hour: the candle that closed then prices the simulated account.
pub fn anchor_time(now: Timestamp) -> Timestamp {
    Timestamp::from_unix_ms(now.unix_ms().div_euclid(HOUR_MS) * HOUR_MS)
}

/// The simulated data behind each attachment, in the order they were attached. `anchor` is
/// the price at `anchor_time`, `last` the live price.
pub fn attached(
    account: AccountId,
    instrument: &Instrument,
    (anchor, last): (f64, f64),
    kinds: &[AssistantAttachment],
    now: Timestamp,
) -> Vec<Attached> {
    let account_seed = seed(&account.to_string());
    let seed = account_seed ^ seed(instrument.id.as_str());
    let hour = now.unix_ms().div_euclid(HOUR_MS);
    let book = Book {
        instrument,
        anchor,
        last,
    };
    kinds
        .iter()
        .map(|kind| match kind {
            AssistantAttachment::LatestTrade => book.latest_trade(seed, hour),
            AssistantAttachment::OpenPositions => book.position(seed, hour, now),
            AssistantAttachment::OpenOrders => book.order(seed, hour, now),
            AssistantAttachment::Portfolio => book.portfolio(account_seed, hour, now),
        })
        .collect()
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

    fn versus_last(&self, at: f64) -> String {
        let change = self.last / at - 1.0;
        format!(
            "the last price is {:.2}% {} it",
            change.abs() * 100.0,
            if change >= 0.0 { "above" } else { "below" }
        )
    }

    fn latest_trade(&self, seed: u64, hour: i64) -> Attached {
        let bought = unit(seed, 1) < 0.6;
        let at = self.anchor * (1.0 + signed(seed, hour * 8 + 3) * 0.025);
        let size = self.size(500.0 + unit(seed, 2) * 4_500.0, at);
        let verb = if bought { "bought" } else { "sold" };
        let ago = Duration::from_secs((1_200.0 + unit(seed, hour * 8 + 4) * 108_000.0) as u64);
        Attached {
            title: format!("Your latest {} trade", self.instrument.id),
            kind: AssistantAttachment::LatestTrade,
            summary: format!("{} {size} at {}", capitalized(verb), self.price(at)),
            sentence: format!(
                "Your latest trade {verb} {size} at {}; {}",
                self.price(at),
                self.versus_last(at)
            ),
            observed_at: Timestamp::from_unix_ms(hour * HOUR_MS) - ago,
        }
    }

    fn position(&self, seed: u64, hour: i64, now: Timestamp) -> Attached {
        let long = unit(seed, 5) < 0.65;
        let entry = self.anchor * (1.0 + signed(seed, hour * 8 + 6) * 0.04);
        let notional = 1_000.0 + unit(seed, 7) * 9_000.0;
        let direction = if long { 1.0 } else { -1.0 };
        let pnl = (self.last - entry) * notional / entry * direction;
        let side = if long { "long" } else { "short" };
        Attached {
            title: format!("Your open {} position", self.instrument.id),
            kind: AssistantAttachment::OpenPositions,
            summary: format!(
                "{} {}, {}",
                capitalized(side),
                self.size(notional, entry),
                money(pnl, true)
            ),
            sentence: format!(
                "You hold a {side} of {} from {}, an unrealized {} of {} ({:+.2}%) at the last price",
                self.size(notional, entry),
                self.price(entry),
                if pnl >= 0.0 { "gain" } else { "loss" },
                money(pnl.abs(), false),
                pnl / notional * 100.0
            ),
            observed_at: now,
        }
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

    /// Account-wide: it depends on the account and the hour, not the instrument on screen,
    /// though it always holds some of that instrument's asset.
    fn portfolio(&self, seed: u64, hour: i64, now: Timestamp) -> Attached {
        let value = (5_000.0 + unit(seed, 20) * 45_000.0) * (1.0 + signed(seed, hour) * 0.02);
        let mut assets = vec![QUOTE, "BTC", "ETH"];
        let base = self.instrument.base.as_str();
        if !assets.contains(&base) {
            assets.push(base);
        }
        let weights: Vec<f64> = (0..assets.len())
            .map(|index| 0.2 + unit(seed, 21 + index as i64))
            .collect();
        let total: f64 = weights.iter().sum();
        let mut shares: Vec<u32> = weights
            .iter()
            .map(|weight| (weight / total * 100.0).round() as u32)
            .collect();
        // Rounding can miss 100 by a point; the largest share absorbs it.
        let sum: u32 = shares.iter().sum();
        if let Some(largest) = shares.iter_mut().max() {
            *largest = (*largest + 100).saturating_sub(sum);
        }
        let mut split: Vec<(u32, &str)> = shares.into_iter().zip(assets).collect();
        split.sort_by_key(|(share, _)| std::cmp::Reverse(*share));
        let parts: Vec<String> = split
            .iter()
            .map(|(share, asset)| format!("{share}% {asset}"))
            .collect();
        let (last, rest) = parts.split_last().expect("at least three assets");
        let base_share = split
            .iter()
            .find(|(_, asset)| *asset == base)
            .map_or(0, |(share, _)| *share);
        Attached {
            title: "Your portfolio".to_owned(),
            kind: AssistantAttachment::Portfolio,
            summary: format!("{} across {} assets", money(value, false), split.len()),
            sentence: format!(
                "Your portfolio is worth {}, split {} and {last}, so {base} is {base_share}% of it",
                money(value, false),
                rest.join(", ")
            ),
            observed_at: now,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        market::{InstrumentId, InstrumentKind},
        mock::market::VENUE,
    };

    fn instrument(base: &str) -> Instrument {
        Instrument {
            id: InstrumentId::of(base, QUOTE, InstrumentKind::Perpetual).unwrap(),
            base: base.to_owned(),
            name: base.to_owned(),
            quote: QUOTE.to_owned(),
            kind: InstrumentKind::Perpetual,
            price_decimals: 1,
            venue: VENUE.to_owned(),
        }
    }

    #[test]
    fn data_holds_still_within_the_hour_and_differs_by_account() {
        let account = AccountId::new();
        let now = Timestamp::from_unix_ms(1_800_000_000_000);
        let read = |account, now| {
            attached(
                account,
                &instrument("ETH"),
                (3_000.0, 3_000.0),
                AssistantAttachment::ALL,
                now,
            )
            .into_iter()
            .map(|item| item.sentence)
            .collect::<Vec<_>>()
        };
        let first = read(account, now);
        assert_eq!(first.len(), 4);
        assert_eq!(first, read(account, now + Duration::from_secs(60)));
        assert_ne!(first, read(AccountId::new(), now));
    }

    #[test]
    fn the_portfolio_adds_up_and_holds_the_asset_on_screen() {
        for index in 0..200 {
            let now = Timestamp::from_unix_ms(1_800_000_000_000 + index * HOUR_MS);
            let [portfolio] = attached(
                AccountId::new(),
                &instrument("SOL"),
                (150.0, 150.0),
                &[AssistantAttachment::Portfolio],
                now,
            )
            .try_into()
            .ok()
            .unwrap();
            let shares: u32 = portfolio
                .sentence
                .split_whitespace()
                .filter_map(|word| word.strip_suffix('%')?.parse::<u32>().ok())
                .take(4)
                .sum();
            assert_eq!(shares, 100, "{}", portfolio.sentence);
            assert!(
                portfolio.sentence.contains("% SOL"),
                "{}",
                portfolio.sentence
            );
        }
    }

    #[test]
    fn trades_happen_before_now() {
        let now = Timestamp::from_unix_ms(1_800_000_000_000);
        let trade = attached(
            AccountId::new(),
            &instrument("BTC"),
            (97_000.0, 97_000.0),
            &[AssistantAttachment::LatestTrade],
            now,
        );
        assert!(trade[0].observed_at < now);
    }
}
