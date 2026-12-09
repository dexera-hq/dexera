//! The dictionaries of the deterministic stages: the words of each category, the markets Dexera
//! tracks in news and their names, and the tone of a sentence. One table each, read by the
//! classifier and the impact model alike. Changing a table changes what new items get; stored
//! items keep the version they were made with (`provenance`).

use super::NewsCategory;
use crate::market::InstrumentId;

/// A market news can name, the Hyperliquid perpetual it trades as, and the words that name it.
#[derive(Debug, Clone, Copy)]
pub struct TrackedMarket {
    /// An `InstrumentId` (`id`).
    pub instrument: &'static str,
    pub terms: &'static [&'static str],
    /// Rates and risk appetite move it even when it is not named: Bitcoin and Ether as the
    /// market's risk assets, gold (PAXG) as its haven.
    pub macro_role: MacroRole,
}

/// A market the macro rules leave alone unless it is `moved_as` a role.
const fn market(instrument: &'static str, terms: &'static [&'static str]) -> TrackedMarket {
    TrackedMarket {
        instrument,
        terms,
        macro_role: MacroRole::None,
    }
}

impl TrackedMarket {
    const fn moved_as(self, macro_role: MacroRole) -> Self {
        Self { macro_role, ..self }
    }

    /// Its instrument id; `impact`'s tests hold every one to the pattern.
    pub fn id(&self) -> InstrumentId {
        InstrumentId::parse(self.instrument)
            .unwrap_or_else(|| unreachable!("tracked markets are valid ids"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MacroRole {
    None,
    RiskAsset,
    Haven,
}

/// Every Hyperliquid perpetual news can name without doubt, the largest first and gold last.
/// Symbols that are also common words (SOL, LINK, SUI, ARB, HYPE, NEAR, OP, DOT) and names that
/// are (Stellar, Cosmos, Optimism, Trump) are matched by a fuller name only; markets news rarely
/// names unambiguously are left out.
pub const TRACKED: &[TrackedMarket] = &[
    market("BTC-PERP", &["bitcoin", "btc", "bitcoins"]).moved_as(MacroRole::RiskAsset),
    market("ETH-PERP", &["ether", "ethereum", "eth"]).moved_as(MacroRole::RiskAsset),
    market("SOL-PERP", &["solana"]),
    market("XRP-PERP", &["xrp", "ripple"]),
    market("BNB-PERP", &["bnb", "bnb chain"]),
    market("DOGE-PERP", &["dogecoin", "doge"]),
    market("HYPE-PERP", &["hyperliquid"]),
    market("LINK-PERP", &["chainlink"]),
    market("AVAX-PERP", &["avalanche", "avax"]),
    market("SUI-PERP", &["sui network", "sui blockchain"]),
    market("ARB-PERP", &["arbitrum"]),
    market("ADA-PERP", &["cardano"]),
    market("TRX-PERP", &["tron", "trx"]),
    market("LTC-PERP", &["litecoin", "ltc"]),
    market("BCH-PERP", &["bitcoin cash", "bch"]),
    market("DOT-PERP", &["polkadot"]),
    market("XLM-PERP", &["stellar lumens", "xlm"]),
    market("HBAR-PERP", &["hedera", "hbar"]),
    market("ETC-PERP", &["ethereum classic"]),
    market("XMR-PERP", &["monero", "xmr"]),
    market("ZEC-PERP", &["zcash", "zec"]),
    market("NEAR-PERP", &["near protocol"]),
    market("APT-PERP", &["aptos"]),
    market("ICP-PERP", &["internet computer"]),
    market("FIL-PERP", &["filecoin"]),
    market("ATOM-PERP", &["cosmos hub", "cosmos network"]),
    market("ALGO-PERP", &["algorand"]),
    market("POL-PERP", &["polygon"]),
    market("OP-PERP", &["op mainnet", "optimism network"]),
    market("UNI-PERP", &["uniswap"]),
    market("AAVE-PERP", &["aave"]),
    market("ENA-PERP", &["ethena"]),
    market("ONDO-PERP", &["ondo finance", "ondo"]),
    market("TAO-PERP", &["bittensor"]),
    market("WLD-PERP", &["worldcoin"]),
    market("TIA-PERP", &["celestia"]),
    market("INJ-PERP", &["injective"]),
    market("SEI-PERP", &["sei network"]),
    market("RENDER-PERP", &["render network"]),
    market("LDO-PERP", &["lido", "lido dao"]),
    market("CRV-PERP", &["curve finance"]),
    market("PENDLE-PERP", &["pendle"]),
    market("MORPHO-PERP", &["morpho"]),
    market("ENS-PERP", &["ethereum name service"]),
    market("EIGEN-PERP", &["eigenlayer"]),
    market("ZRO-PERP", &["layerzero"]),
    market("JUP-PERP", &["jupiter exchange"]),
    market("PYTH-PERP", &["pyth network"]),
    market("JTO-PERP", &["jito"]),
    market("STRK-PERP", &["starknet"]),
    market("ZK-PERP", &["zksync"]),
    market("MON-PERP", &["monad"]),
    market("LINEA-PERP", &["linea"]),
    market("MEGA-PERP", &["megaeth"]),
    market("BERA-PERP", &["berachain"]),
    market("KAS-PERP", &["kaspa"]),
    market("RUNE-PERP", &["thorchain"]),
    market("DYDX-PERP", &["dydx"]),
    market("GMX-PERP", &["gmx"]),
    market("SNX-PERP", &["synthetix"]),
    market("AERO-PERP", &["aerodrome"]),
    market("WLFI-PERP", &["world liberty financial", "wlfi"]),
    market(
        "TRUMP-PERP",
        &["trump memecoin", "trump meme coin", "official trump"],
    ),
    market("KPEPE-PERP", &["pepe"]),
    market("KSHIB-PERP", &["shiba inu", "shib"]),
    market("KBONK-PERP", &["bonk"]),
    market("WIF-PERP", &["dogwifhat"]),
    market("PENGU-PERP", &["pudgy penguins"]),
    market("FARTCOIN-PERP", &["fartcoin"]),
    market("VIRTUAL-PERP", &["virtuals protocol"]),
    market("PUMP-PERP", &["pump fun"]),
    market("APE-PERP", &["apecoin"]),
    market("PAXG-PERP", &["gold", "bullion", "xau", "paxg"]).moved_as(MacroRole::Haven),
];

/// Words that place a story in a category. Two words in a row are one term.
pub const CATEGORY_TERMS: &[(NewsCategory, &[&str])] = &[
    (
        NewsCategory::CentralBanks,
        &[
            "fed",
            "fomc",
            "federal reserve",
            "powell",
            "ecb",
            "lagarde",
            "boj",
            "bank of japan",
            "ueda",
            "boe",
            "bank of england",
            "bailey",
            "rba",
            "rbnz",
            "snb",
            "pboc",
            "boc",
            "bank of canada",
            "central bank*",
            "rate decision",
            "rate cut*",
            "rate hike*",
            "interest rate*",
            "policy rate",
            "monetary policy",
            "dot plot",
            "minutes",
        ],
    ),
    (
        NewsCategory::Macro,
        &[
            "cpi",
            "ppi",
            "pce",
            "inflation",
            "gdp",
            "payrolls",
            "nonfarm",
            "nfp",
            "unemployment",
            "jobless claims",
            "pmi",
            "ism",
            "retail sales",
            "consumer confidence",
            "consumer sentiment",
            "economic data",
            "recession",
            "growth",
            "industrial production",
            "trade balance",
            "housing starts",
            "wages",
            "treasury yield*",
            "bond yield*",
            "yields",
        ],
    ),
    (
        NewsCategory::Crypto,
        &[
            "crypto",
            "cryptocurrency",
            "cryptocurrencies",
            "bitcoin",
            "btc",
            "ether",
            "ethereum",
            "solana",
            "xrp",
            "stablecoin*",
            "blockchain",
            "defi",
            "altcoin*",
            "token*",
            "spot etf",
            "coinbase",
            "binance",
            "hyperliquid",
            "on chain",
            "onchain",
            "memecoin*",
            "digital asset*",
        ],
    ),
    (
        NewsCategory::Regulation,
        &[
            "sec",
            "cftc",
            "regulator*",
            "regulation*",
            "lawsuit*",
            "court",
            "legislation",
            "bill",
            "senate",
            "congress",
            "ban",
            "bans",
            "banned",
            "approv*",
            "license*",
            "compliance",
            "sanction*",
            "probe",
            "investigation",
            "enforcement",
        ],
    ),
    (
        NewsCategory::Commodities,
        &[
            "oil",
            "crude",
            "brent",
            "wti",
            "opec",
            "gold",
            "silver",
            "copper",
            "natural gas",
            "lng",
            "commodit*",
            "bullion",
            "barrel*",
            "tanker*",
            "refiner*",
            "wheat",
        ],
    ),
    (
        NewsCategory::Equities,
        &[
            "stock*",
            "equit*",
            "s p 500",
            "sp500",
            "nasdaq",
            "dow",
            "dax",
            "nikkei",
            "ftse",
            "earnings",
            "shares",
            "ipo",
            "index futures",
            "nvidia",
            "apple",
            "tesla",
            "microsoft",
        ],
    ),
    (
        NewsCategory::Forex,
        &[
            "dollar",
            "usd",
            "eur",
            "euro",
            "yen",
            "jpy",
            "sterling",
            "gbp",
            "pound",
            "yuan",
            "cny",
            "aud",
            "nzd",
            "cad",
            "chf",
            "fx",
            "forex",
            "currency",
            "currencies",
            "eurusd",
            "usdjpy",
            "gbpusd",
            "option expir*",
        ],
    ),
    (
        NewsCategory::Geopolitics,
        &[
            "war",
            "military",
            "missile*",
            "strike*",
            "attack*",
            "ceasefire",
            "truce",
            "invasion",
            "iran",
            "israel",
            "russia",
            "ukraine",
            "china",
            "taiwan",
            "north korea",
            "tariff*",
            "trade war",
            "election*",
            "geopolitic*",
            "hormuz",
            "blockade",
        ],
    ),
    (
        NewsCategory::Technical,
        &[
            "technical analysis",
            "support",
            "resistance",
            "chart",
            "moving average*",
            "trendline",
            "fibonacci",
            "breakout",
            "rsi",
            "levels",
            "pattern",
        ],
    ),
];

/// What a term says about where something goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Up,
    Down,
    /// Easier policy: cuts, stimulus.
    Dovish,
    /// Tighter policy: hikes, higher for longer.
    Hawkish,
    /// Conflict growing.
    Escalation,
    /// Conflict easing.
    Easing,
}

pub const TONE_TERMS: &[(Tone, &[&str])] = &[
    (
        Tone::Up,
        &[
            "surg*",
            "soar*",
            "jump*",
            "rall*",
            "rise",
            "rises",
            "rising",
            "rose",
            "gain*",
            "climb*",
            "record high*",
            "all time high*",
            "rebound*",
            "beat*",
            "inflow*",
            "bullish",
            "upgrade*",
            "approv*",
            "adopt*",
            "boost*",
            "higher",
        ],
    ),
    (
        Tone::Down,
        &[
            "fall",
            "falls",
            "falling",
            "fell",
            "drop*",
            "slid*",
            "slump*",
            "plung*",
            "tumbl*",
            "sink*",
            "sank",
            "crash*",
            "loss*",
            "outflow*",
            "bearish",
            "downgrade*",
            "hack*",
            "exploit*",
            "liquidat*",
            "sell off",
            "selloff",
            "lawsuit*",
            "ban",
            "bans",
            "banned",
            "lower",
            "miss*",
        ],
    ),
    (
        Tone::Dovish,
        &[
            "rate cut*",
            "cut rates",
            "cuts rates",
            "dovish",
            "easing",
            "stimulus",
            "lower rates",
        ],
    ),
    (
        Tone::Hawkish,
        &[
            "rate hike*",
            "hike",
            "hikes",
            "hiking",
            "raise rates",
            "raises rates",
            "hawkish",
            "tightening",
            "higher for longer",
            "sticky inflation",
            "hot inflation",
        ],
    ),
    (
        Tone::Escalation,
        &[
            "attack*",
            "strike*",
            "missile*",
            "escalat*",
            "invasion",
            "blockade",
            "war",
            "retaliat*",
            "sanction*",
            "tariff*",
        ],
    ),
    (
        Tone::Easing,
        &[
            "ceasefire",
            "truce",
            "peace",
            "de escalat*",
            "deescalat*",
            "peace deal",
            "trade deal",
        ],
    ),
];

/// Every tracked market's instrument id, in table order: the markets the Intelligence page can
/// filter by. Exported with the contract.
pub fn tracked_instruments() -> Vec<&'static str> {
    TRACKED.iter().map(|market| market.instrument).collect()
}

/// Rows a read of one row per tracked market returns at most: every tracked one, with room.
pub const MAX_MARKET_ROWS: u32 = 200;

/// The tracked market after `last`, in `TRACKED` order; the first without one, or when `last` is
/// no longer tracked. Runs that read one market at a time take turns with it.
pub fn next_tracked(last: Option<&InstrumentId>) -> InstrumentId {
    let index = last
        .and_then(|last| {
            TRACKED
                .iter()
                .position(|market| market.instrument == last.as_str())
        })
        .map_or(0, |last| (last + 1) % TRACKED.len());
    TRACKED[index].id()
}

/// Whether news is matched against `id`.
pub fn is_tracked(id: &InstrumentId) -> bool {
    TRACKED
        .iter()
        .any(|market| market.instrument == id.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markets_take_turns_in_tracked_order() {
        let first = next_tracked(None);
        assert_eq!(first, TRACKED[0].id());
        assert_eq!(next_tracked(Some(&first)), TRACKED[1].id());
        let last = TRACKED[TRACKED.len() - 1].id();
        assert_eq!(next_tracked(Some(&last)), first);
        let untracked = InstrumentId::parse("NOPE-PERP").unwrap();
        assert_eq!(next_tracked(Some(&untracked)), first);
    }
}
