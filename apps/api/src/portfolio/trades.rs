//! Closed trades, what they add up to and the query that filters them.

use std::collections::{BTreeMap, HashMap};

use super::{
    MAX_ASSETS, MAX_LISTED, PortfolioError,
    amount::{PortfolioAmount as Amount, cents, price, quantity},
    models::{
        PortfolioAssetSeries, PortfolioOutcome, PortfolioPoint, PortfolioQuery, PortfolioSide,
        PortfolioTrade, ReplayTradeRef,
    },
    statistics::{Closed, statistics},
};
use crate::{
    clock::Timestamp,
    store::WalletId,
    wallets::{ledger::Trip, store::ReadWallet},
};

/// A trade's id: enough of its wallet's to tell two wallets apart, and its number there.
pub(super) fn trade_id(wallet: WalletId, number: u32) -> String {
    format!("{:.8}-{number}", wallet.to_string())
}

/// A closed trade of the period.
pub(super) struct Done<'a> {
    pub id: String,
    wallet: WalletId,
    trip: &'a Trip,
    closed: Timestamp,
    net: Option<Amount>,
}

impl Done<'_> {
    /// For statistics, when the whole trade is known.
    fn results(&self) -> Result<Option<Closed>, PortfolioError> {
        let (Some(net), Some(opened)) = (self.net, self.trip.opened) else {
            return Ok(None);
        };
        Ok(Some(Closed {
            net,
            held: opened.until(self.closed),
        }))
    }

    fn matches(&self, query: &PortfolioQuery) -> bool {
        let text = format!("{} {}", self.trip.market.asset(), self.id).to_lowercase();
        text.contains(&query.search.trim().to_lowercase())
            && query.side.is_none_or(|side| side == self.trip.side())
            && match query.outcome {
                PortfolioOutcome::All => true,
                PortfolioOutcome::Wins => self.net.is_some_and(|net| net.units() > 0),
                PortfolioOutcome::Losses => self.net.is_some_and(|net| net.units() < 0),
            }
    }

    fn shown(&self) -> Result<PortfolioTrade, PortfolioError> {
        let Self { trip, .. } = self;
        let known = |value| trip.whole().then(|| cents(value)).transpose();
        let exit = trip.exit_value.over(trip.exited)?.ok_or(PortfolioError)?;
        let entry = match trip.opened {
            Some(_) => trip.entry_value.over(trip.entered)?,
            None => None,
        };
        Ok(PortfolioTrade {
            replay_ref: ReplayTradeRef {
                wallet: self.wallet,
                number: trip.number,
            },
            id: self.id.clone(),
            asset: trip.market.asset().to_owned(),
            side: trip.side(),
            // Of a trade opened before the history, only what it closed is known.
            quantity: quantity(match trip.opened {
                Some(_) => trip.entered,
                None => trip.exited,
            })?,
            opened_at_ms: trip.opened,
            entry_price: entry.map(price).transpose()?,
            closed_at_ms: self.closed,
            exit_price: price(exit)?,
            gross_pnl: known(trip.gross)?,
            fees: known(trip.fees)?,
            funding: known(trip.funding)?,
            net_pnl: self.net,
            liquidated: trip.liquidated,
        })
    }
}

impl Trip {
    fn side(&self) -> PortfolioSide {
        PortfolioSide::of(self.short)
    }
}

/// The trades that closed in a period, newest first.
#[derive(Default)]
pub(super) struct Trades<'a>(Vec<Done<'a>>);

impl<'a> Trades<'a> {
    pub fn closed(
        wallets: &[ReadWallet<'a>],
        start: Timestamp,
        end: Timestamp,
    ) -> Result<Self, PortfolioError> {
        let mut done = Vec::new();
        for ReadWallet { wallet, ledger } in wallets {
            for trip in &ledger.trips {
                if let Some(closed) = trip.closed.filter(|at| *at > start && *at <= end) {
                    done.push(Done {
                        id: trade_id(wallet.id, trip.number),
                        wallet: wallet.id,
                        trip,
                        closed,
                        net: trip.net()?.map(cents).transpose()?,
                    });
                }
            }
        }
        done.sort_by(|a, b| b.closed.cmp(&a.closed).then_with(|| a.id.cmp(&b.id)));
        Ok(Self(done))
    }

    pub fn results(&self) -> Result<Vec<Closed>, PortfolioError> {
        results(self.0.iter())
    }

    /// Whether more closed than are listed.
    pub fn cut(&self) -> bool {
        self.0.len() > MAX_LISTED
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// The newest of the period, and the newest that match the query, which may reach past those.
    pub fn listed(&self, query: &PortfolioQuery) -> Result<Listed, PortfolioError> {
        let matching = || self.0.iter().filter(|trade| trade.matches(query));
        let newest: Vec<&Done> = self.0.iter().take(MAX_LISTED).collect();
        let matching_count = matching().count();
        let offset = query
            .at_trade
            .and_then(|number| {
                matching().position(|t| Some(t.wallet) == query.wallet && t.trip.number == number)
            })
            .map(|i| i / MAX_LISTED * MAX_LISTED)
            .unwrap_or_else(|| {
                (query.offset as usize)
                    .min(matching_count.saturating_sub(1) / MAX_LISTED * MAX_LISTED)
            });
        let found: Vec<&Done> = matching().skip(offset).take(MAX_LISTED).collect();
        let listed: BTreeMap<&str, &Done> = newest
            .iter()
            .chain(&found)
            .map(|trade| (trade.id.as_str(), *trade))
            .collect();
        let ids = |list: &[&Done]| list.iter().map(|trade| trade.id.clone()).collect();
        Ok(Listed {
            offset,
            matching_count,
            trades: listed
                .into_values()
                .map(Done::shown)
                .collect::<Result<_, _>>()?,
            closed_ids: ids(&newest),
            filtered_ids: ids(&found),
            filtered_net: Amount::sum(matching().filter_map(|trade| trade.net))?,
        })
    }

    /// Cumulative net realized results over the points, of the assets with the most whole trades.
    pub fn series(
        &self,
        points: &[PortfolioPoint],
    ) -> Result<Vec<PortfolioAssetSeries>, PortfolioError> {
        let mut by_asset: HashMap<&str, Vec<&Done>> = HashMap::new();
        for trade in self.0.iter().filter(|trade| trade.net.is_some()) {
            by_asset
                .entry(trade.trip.market.asset())
                .or_default()
                .push(trade);
        }
        let mut assets: Vec<_> = by_asset.into_iter().collect();
        assets.sort_by(|(a, x), (b, y)| y.len().cmp(&x.len()).then_with(|| a.cmp(b)));
        assets.truncate(MAX_ASSETS);
        assets
            .into_iter()
            .map(|(asset, trades)| {
                let mut by_close = trades.iter().rev().peekable();
                let mut net = Amount::ZERO;
                let mut values = Vec::with_capacity(points.len());
                for point in points {
                    while let Some(trade) = by_close.next_if(|trade| trade.closed <= point.at_ms) {
                        net = net.checked_add(trade.net.ok_or(PortfolioError)?)?;
                    }
                    values.push(net);
                }
                Ok(PortfolioAssetSeries {
                    asset: asset.to_owned(),
                    stats: statistics(&results(trades.into_iter())?)?,
                    flat: values.windows(2).all(|pair| pair[0] == pair[1]),
                    values,
                })
            })
            .collect()
    }
}

fn results<'a, 'b: 'a>(
    trades: impl Iterator<Item = &'a Done<'b>>,
) -> Result<Vec<Closed>, PortfolioError> {
    trades
        .filter_map(|trade| trade.results().transpose())
        .collect()
}

/// What the answer lists of them.
pub(super) struct Listed {
    pub matching_count: usize,
    pub offset: usize,
    pub trades: Vec<PortfolioTrade>,
    pub closed_ids: Vec<String>,
    pub filtered_ids: Vec<String>,
    pub filtered_net: Amount,
}
