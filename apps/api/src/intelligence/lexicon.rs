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

impl TrackedMarket {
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

/// Every market news is matched against, most traded first. Symbols that are also common words
/// (SOL, LINK, SUI, ARB, HYPE) are matched by their full names only.
pub const TRACKED: &[TrackedMarket] = &[
    TrackedMarket {
        instrument: "BTC-PERP",
        terms: &["bitcoin", "btc", "bitcoins"],
        macro_role: MacroRole::RiskAsset,
    },
    TrackedMarket {
        instrument: "ETH-PERP",
        terms: &["ether", "ethereum", "eth"],
        macro_role: MacroRole::RiskAsset,
    },
    TrackedMarket {
        instrument: "SOL-PERP",
        terms: &["solana"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "XRP-PERP",
        terms: &["xrp", "ripple"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "BNB-PERP",
        terms: &["bnb", "bnb chain"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "DOGE-PERP",
        terms: &["dogecoin", "doge"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "HYPE-PERP",
        terms: &["hyperliquid"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "LINK-PERP",
        terms: &["chainlink"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "AVAX-PERP",
        terms: &["avalanche", "avax"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "SUI-PERP",
        terms: &["sui network", "sui blockchain"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ARB-PERP",
        terms: &["arbitrum"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "PAXG-PERP",
        terms: &["gold", "bullion", "xau", "paxg"],
        macro_role: MacroRole::Haven,
    },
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
