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

/// Every Hyperliquid perpetual news can name without doubt, the largest first and gold last.
/// Symbols that are also common words (SOL, LINK, SUI, ARB, HYPE, NEAR, OP, DOT) and names that
/// are (Stellar, Cosmos, Optimism, Trump) are matched by a fuller name only; markets news rarely
/// names unambiguously are left out.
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
        instrument: "ADA-PERP",
        terms: &["cardano"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "TRX-PERP",
        terms: &["tron", "trx"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "LTC-PERP",
        terms: &["litecoin", "ltc"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "BCH-PERP",
        terms: &["bitcoin cash", "bch"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "DOT-PERP",
        terms: &["polkadot"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "XLM-PERP",
        terms: &["stellar lumens", "xlm"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "HBAR-PERP",
        terms: &["hedera", "hbar"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ETC-PERP",
        terms: &["ethereum classic"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "XMR-PERP",
        terms: &["monero", "xmr"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ZEC-PERP",
        terms: &["zcash", "zec"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "NEAR-PERP",
        terms: &["near protocol"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "APT-PERP",
        terms: &["aptos"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ICP-PERP",
        terms: &["internet computer"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "FIL-PERP",
        terms: &["filecoin"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ATOM-PERP",
        terms: &["cosmos hub", "cosmos network"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ALGO-PERP",
        terms: &["algorand"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "POL-PERP",
        terms: &["polygon"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "OP-PERP",
        terms: &["op mainnet", "optimism network"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "UNI-PERP",
        terms: &["uniswap"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "AAVE-PERP",
        terms: &["aave"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ENA-PERP",
        terms: &["ethena"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ONDO-PERP",
        terms: &["ondo finance", "ondo"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "TAO-PERP",
        terms: &["bittensor"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "WLD-PERP",
        terms: &["worldcoin"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "TIA-PERP",
        terms: &["celestia"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "INJ-PERP",
        terms: &["injective"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "SEI-PERP",
        terms: &["sei network"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "RENDER-PERP",
        terms: &["render network"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "LDO-PERP",
        terms: &["lido", "lido dao"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "CRV-PERP",
        terms: &["curve finance"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "PENDLE-PERP",
        terms: &["pendle"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "MORPHO-PERP",
        terms: &["morpho"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ENS-PERP",
        terms: &["ethereum name service"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "EIGEN-PERP",
        terms: &["eigenlayer"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ZRO-PERP",
        terms: &["layerzero"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "JUP-PERP",
        terms: &["jupiter exchange"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "PYTH-PERP",
        terms: &["pyth network"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "JTO-PERP",
        terms: &["jito"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "STRK-PERP",
        terms: &["starknet"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "ZK-PERP",
        terms: &["zksync"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "MON-PERP",
        terms: &["monad"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "LINEA-PERP",
        terms: &["linea"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "MEGA-PERP",
        terms: &["megaeth"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "BERA-PERP",
        terms: &["berachain"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "KAS-PERP",
        terms: &["kaspa"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "RUNE-PERP",
        terms: &["thorchain"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "DYDX-PERP",
        terms: &["dydx"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "GMX-PERP",
        terms: &["gmx"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "SNX-PERP",
        terms: &["synthetix"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "AERO-PERP",
        terms: &["aerodrome"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "WLFI-PERP",
        terms: &["world liberty financial", "wlfi"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "TRUMP-PERP",
        terms: &["trump memecoin", "trump meme coin", "official trump"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "KPEPE-PERP",
        terms: &["pepe"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "KSHIB-PERP",
        terms: &["shiba inu", "shib"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "KBONK-PERP",
        terms: &["bonk"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "WIF-PERP",
        terms: &["dogwifhat"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "PENGU-PERP",
        terms: &["pudgy penguins"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "FARTCOIN-PERP",
        terms: &["fartcoin"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "VIRTUAL-PERP",
        terms: &["virtuals protocol"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "PUMP-PERP",
        terms: &["pump fun"],
        macro_role: MacroRole::None,
    },
    TrackedMarket {
        instrument: "APE-PERP",
        terms: &["apecoin"],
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
