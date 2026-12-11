//! Hyperliquid's markets and which of them Dexera lists.
//!
//! A `Snapshot` is one read of every perpetual and USDC spot market with its 24 hour statistics.
//! `reconcile` turns it and the stored catalog into the next stored catalog: perpetuals are
//! listed until Hyperliquid delists them; a spot market is listed once its 24 hour volume
//! reaches `MIN_SPOT_VOLUME` and stays listed until it spends `LOW_VOLUME_GRACE` below
//! `KEEP_SPOT_VOLUME`, so markets near the threshold do not come and go. A market that stops
//! being listed stays stored as delisted, with its history, and is listed again if it returns.

use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

use serde::Deserialize;

use super::{AssetContext, Contract, QUOTE, Statistics, VENUE};
use crate::{
    clock::{Timestamp, days},
    market::ProviderError,
    market::{Instrument, InstrumentId, InstrumentKind, history::StoredInstrument},
    store::CatalogVersion,
};

/// Hyperliquid prices carry at most five significant figures and at most this many decimals
/// minus the asset's size decimals.
const SIGNIFICANT_FIGURES: i32 = 5;
const PERPETUAL_DECIMALS: i32 = 6;
const SPOT_DECIMALS: i32 = 8;
/// The contract's limit on `Instrument::price_decimals`.
const MAX_DECIMALS: i32 = 8;
/// A spot market is listed once its 24 hour volume, in USDC, reaches this: most of
/// Hyperliquid's hundreds of spot tokens barely trade.
pub const MIN_SPOT_VOLUME: f64 = 100_000.0;
/// A listed spot market stays listed while its volume is at least this.
pub const KEEP_SPOT_VOLUME: f64 = 50_000.0;
/// A listed spot market below `KEEP_SPOT_VOLUME` this long is delisted.
pub const LOW_VOLUME_GRACE: Duration = days(7);

#[derive(Deserialize)]
pub(super) struct PerpetualMeta {
    universe: Vec<PerpetualAsset>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PerpetualAsset {
    name: String,
    sz_decimals: u8,
    #[serde(default)]
    max_leverage: Option<u32>,
    #[serde(default)]
    is_delisted: bool,
}

impl PerpetualAsset {
    fn contract(&self) -> Contract {
        Contract::Perpetual {
            max_leverage: self.max_leverage,
        }
    }
}

impl PerpetualMeta {
    /// Each perpetual with its context: a `metaAndAssetCtxs` reply lists both in the same order,
    /// so a reply whose lengths differ is one this adapter does not understand.
    fn with_contexts<'a>(
        &'a self,
        contexts: &'a [AssetContext],
    ) -> Result<impl Iterator<Item = (&'a PerpetualAsset, &'a AssetContext)>, ProviderError> {
        if self.universe.len() != contexts.len() {
            tracing::error!("hyperliquid_contexts_mismatched");
            return Err(ProviderError);
        }
        Ok(self.universe.iter().zip(contexts))
    }
}

#[derive(Deserialize)]
pub(super) struct SpotMeta {
    universe: Vec<SpotPair>,
    tokens: Vec<SpotToken>,
}

#[derive(Deserialize)]
struct SpotPair {
    /// Base and quote token indexes.
    tokens: [usize; 2],
    /// The coin name requests use: `PURR/USDC` or `@107`.
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SpotToken {
    name: String,
    sz_decimals: u8,
    index: usize,
    full_name: Option<String>,
}

/// One market as Hyperliquid describes it now.
#[derive(Debug, Clone)]
pub(super) struct Candidate {
    pub instrument: Instrument,
    /// The name Hyperliquid's requests use for it.
    pub coin: String,
    pub statistics: Statistics,
    /// Hyperliquid marks the perpetual delisted.
    pub delisted: bool,
}

/// Every perpetual (Hyperliquid's order, Bitcoin first), then every USDC spot market by volume.
#[derive(Debug, Default)]
pub(super) struct Snapshot {
    candidates: Vec<Candidate>,
    by_coin: HashMap<String, usize>,
}

impl Snapshot {
    pub fn parse(
        (perpetuals, contexts): (PerpetualMeta, Vec<AssetContext>),
        (spot, spot_contexts): (SpotMeta, Vec<AssetContext>),
    ) -> Result<Self, ProviderError> {
        let mut candidates: Vec<Candidate> = perpetuals
            .with_contexts(&contexts)?
            .filter_map(|(asset, context)| {
                let mut found = candidate(
                    &asset.name,
                    &asset.name,
                    name_of(&asset.name, None),
                    asset.contract(),
                    PERPETUAL_DECIMALS - i32::from(asset.sz_decimals),
                    context,
                )?;
                found.delisted = asset.is_delisted;
                Some(found)
            })
            .collect();

        let tokens: HashMap<usize, &SpotToken> = spot
            .tokens
            .iter()
            .map(|token| (token.index, token))
            .collect();
        let contexts = spot_by_coin(&spot_contexts)?;
        let mut spot_candidates: Vec<Candidate> = spot
            .universe
            .iter()
            .filter_map(|pair| {
                let base = tokens.get(&pair.tokens[0])?;
                let quote = tokens.get(&pair.tokens[1])?;
                let context = contexts.get(pair.name.as_str())?;
                if quote.name != QUOTE {
                    return None;
                }
                candidate(
                    &base.name,
                    &pair.name,
                    name_of(&base.name, base.full_name.as_deref()),
                    Contract::Spot,
                    SPOT_DECIMALS - i32::from(base.sz_decimals),
                    context,
                )
            })
            .collect();
        spot_candidates.sort_by(|a, b| {
            b.statistics
                .notional_volume
                .total_cmp(&a.statistics.notional_volume)
        });
        candidates.extend(spot_candidates);

        // The first market with an id keeps it: live perpetuals before delisted ones.
        candidates.sort_by_key(|candidate| candidate.delisted);
        let mut ids = HashSet::new();
        candidates.retain(|candidate| ids.insert(candidate.instrument.id.clone()));
        candidates.sort_by_key(|candidate| {
            (
                candidate.instrument.kind == InstrumentKind::Spot,
                candidate.delisted,
            )
        });
        let by_coin = candidates
            .iter()
            .enumerate()
            .map(|(index, candidate)| (candidate.coin.clone(), index))
            .collect();
        Ok(Self {
            candidates,
            by_coin,
        })
    }

    pub fn statistics(&self, coin: &str) -> Option<&Statistics> {
        self.by_coin
            .get(coin)
            .map(|index| &self.candidates[*index].statistics)
    }
}

/// Each perpetual's 24 hour statistics by coin, from a `metaAndAssetCtxs` reply alone, delisted
/// ones included, as in a `Snapshot`: where a live and a delisted market share a coin, the live
/// one's.
pub(super) fn perpetual_statistics(
    (perpetuals, contexts): (PerpetualMeta, Vec<AssetContext>),
) -> Result<HashMap<String, Statistics>, ProviderError> {
    let mut pairs: Vec<_> = perpetuals.with_contexts(&contexts)?.collect();
    // Live perpetuals first, so the first with a coin keeps it, as in `Snapshot::parse`.
    pairs.sort_by_key(|(asset, _)| asset.is_delisted);
    let mut found = HashMap::new();
    for (asset, context) in pairs {
        if let Some(statistics) = Statistics::from_context(context, asset.contract()) {
            found.entry(asset.name.clone()).or_insert(statistics);
        }
    }
    Ok(found)
}

/// Each spot market's 24 hour statistics by coin (`@107`), from a `spotMetaAndAssetCtxs`
/// reply's contexts alone. Fails, as a `Snapshot` does, when a context has no coin.
pub(super) fn spot_statistics(
    contexts: &[AssetContext],
) -> Result<HashMap<String, Statistics>, ProviderError> {
    Ok(spot_by_coin(contexts)?
        .into_iter()
        .filter_map(|(coin, context)| {
            Some((
                coin.to_owned(),
                Statistics::from_context(context, Contract::Spot)?,
            ))
        })
        .collect())
}

/// Spot contexts by coin. Every spot context names its coin, so one without is a reply this
/// adapter does not understand, not a market to leave out: leaving every market out would
/// delist them all.
fn spot_by_coin(contexts: &[AssetContext]) -> Result<HashMap<&str, &AssetContext>, ProviderError> {
    contexts
        .iter()
        .map(|context| match context.coin.as_deref() {
            Some(coin) => Ok((coin, context)),
            None => {
                tracing::error!("hyperliquid_spot_context_without_coin");
                Err(ProviderError)
            }
        })
        .collect()
}

/// A catalog entry, or None when the symbol cannot be an `InstrumentId` (Hyperliquid writes
/// some in lower case, such as `kPEPE`; the id is upper case and `base` keeps the original)
/// or the statistics are unusable.
fn candidate(
    symbol: &str,
    coin: &str,
    name: String,
    contract: Contract,
    max_decimals: i32,
    context: &AssetContext,
) -> Option<Candidate> {
    let statistics = Statistics::from_context(context, contract)?;
    let kind = match contract {
        Contract::Spot => InstrumentKind::Spot,
        Contract::Perpetual { .. } => InstrumentKind::Perpetual,
    };
    let id = InstrumentId::of(&symbol.to_ascii_uppercase(), QUOTE, kind)?;
    Some(Candidate {
        instrument: Instrument {
            id,
            base: symbol.to_owned(),
            name,
            quote: QUOTE.to_owned(),
            kind,
            price_decimals: price_decimals(statistics.mark, max_decimals),
            venue: VENUE.to_owned(),
        },
        coin: coin.to_owned(),
        statistics,
        delisted: false,
    })
}

/// Decimals of a price near `price`: five significant figures, capped at the market's tick.
pub(super) fn price_decimals(price: f64, max_decimals: i32) -> u8 {
    let max = max_decimals.clamp(0, MAX_DECIMALS);
    let magnitude = price.log10().floor() as i32;
    let decimals = (SIGNIFICANT_FIGURES - 1 - magnitude).clamp(0, max);
    u8::try_from(decimals).unwrap_or(0)
}

/// Hyperliquid names spot tokens but not perpetuals; these are the best known assets.
const NAMES: [(&str, &str); 26] = [
    ("BTC", "Bitcoin"),
    ("ETH", "Ethereum"),
    ("SOL", "Solana"),
    ("HYPE", "Hyperliquid"),
    ("XRP", "XRP"),
    ("DOGE", "Dogecoin"),
    ("LINK", "Chainlink"),
    ("AVAX", "Avalanche"),
    ("SUI", "Sui"),
    ("ARB", "Arbitrum"),
    ("BNB", "BNB"),
    ("LTC", "Litecoin"),
    ("ADA", "Cardano"),
    ("DOT", "Polkadot"),
    ("ATOM", "Cosmos"),
    ("OP", "Optimism"),
    ("APT", "Aptos"),
    ("NEAR", "NEAR Protocol"),
    ("TRX", "TRON"),
    ("TON", "Toncoin"),
    ("BCH", "Bitcoin Cash"),
    ("UNI", "Uniswap"),
    ("AAVE", "Aave"),
    ("ENA", "Ethena"),
    ("S", "Sonic"),
    ("W", "Wormhole"),
];

fn name_of(symbol: &str, full_name: Option<&str>) -> String {
    full_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .or_else(|| {
            NAMES
                .iter()
                .find(|(known, _)| *known == symbol)
                .map(|(_, name)| *name)
        })
        .unwrap_or(symbol)
        .to_owned()
}

/// The next stored catalog from the current one and a fresh snapshot, applying the listing
/// rules in the module documentation. Listed markets are numbered in snapshot order. Returns
/// every record, changed or not.
pub(super) fn reconcile(
    stored: &[StoredInstrument],
    snapshot: &Snapshot,
    now: Timestamp,
) -> Vec<StoredInstrument> {
    let previous: HashMap<&InstrumentId, &StoredInstrument> = stored
        .iter()
        .map(|record| (&record.instrument.id, record))
        .collect();
    let mut seen = HashSet::new();
    let mut next = Vec::new();
    let mut position = 0;
    for candidate in &snapshot.candidates {
        let id = &candidate.instrument.id;
        let before = previous.get(id).copied();
        let was_listed = before.is_some_and(|record| record.listed);
        let volume = candidate.statistics.notional_volume;
        let (listed, low_volume_since) = match candidate.instrument.kind {
            InstrumentKind::Perpetual => (!candidate.delisted, None),
            InstrumentKind::Spot if was_listed && volume >= KEEP_SPOT_VOLUME => (true, None),
            InstrumentKind::Spot if was_listed => {
                let since = before
                    .and_then(|record| record.low_volume_since)
                    .unwrap_or(now);
                (now < since + LOW_VOLUME_GRACE, Some(since))
            }
            InstrumentKind::Spot => (volume >= MIN_SPOT_VOLUME, None),
        };
        // A market never listed is not stored.
        if !listed && before.is_none() {
            continue;
        }
        seen.insert(id);
        next.push(StoredInstrument {
            instrument: candidate.instrument.clone(),
            coin: candidate.coin.clone(),
            position: if listed {
                position += 1;
                position - 1
            } else {
                before.map_or(0, |record| record.position)
            },
            listed,
            listed_at: before.map_or(now, |record| record.listed_at),
            low_volume_since: low_volume_since.filter(|_| listed),
            delisted_at: if listed {
                None
            } else {
                before.and_then(|record| record.delisted_at).or(Some(now))
            },
        });
    }
    // Markets Hyperliquid no longer reports at all.
    next.extend(
        stored
            .iter()
            .filter(|record| !seen.contains(&record.instrument.id))
            .map(|record| StoredInstrument {
                listed: false,
                low_volume_since: None,
                delisted_at: record.delisted_at.or(Some(now)),
                ..record.clone()
            }),
    );
    next
}

/// One market of the catalog the API serves.
#[derive(Debug, Clone)]
pub(super) struct Entry {
    pub instrument: Instrument,
    pub coin: String,
    pub listed: bool,
}

impl From<StoredInstrument> for Entry {
    fn from(record: StoredInstrument) -> Self {
        Self {
            instrument: record.instrument,
            coin: record.coin,
            listed: record.listed,
        }
    }
}

/// The catalog the API serves: the stored catalog, or one derived from a snapshot before the
/// ingester has stored any.
#[derive(Debug, Default, Clone)]
pub(super) struct Listing {
    entries: Vec<Entry>,
    /// The stored catalog's version it was read at; none when it was derived.
    pub version: Option<CatalogVersion>,
}

impl Listing {
    pub fn from_records(
        mut records: Vec<StoredInstrument>,
        version: Option<CatalogVersion>,
    ) -> Self {
        records.sort_by_key(|record| (!record.listed, record.position));
        Self {
            entries: records.into_iter().map(Entry::from).collect(),
            version,
        }
    }

    /// The listed market or the delisted one with this id.
    pub fn find(&self, id: &InstrumentId) -> Option<&Entry> {
        self.entries.iter().find(|entry| &entry.instrument.id == id)
    }

    pub fn listed(&self, id: &InstrumentId) -> Option<&Entry> {
        self.find(id).filter(|entry| entry.listed)
    }

    /// Instruments listed (true) or delisted (false), in catalog order.
    pub fn instruments(&self, listed: bool) -> Vec<Instrument> {
        self.entries
            .iter()
            .filter(|entry| entry.listed == listed)
            .map(|entry| entry.instrument.clone())
            .collect()
    }
}
