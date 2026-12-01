//! A market's name as people read it: `BTC-PERP`, `xyz:TSLA-PERP`, `HYPE-USDC`.

use std::fmt;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Market(String);

const PERPETUAL: &str = "-PERP";

impl Market {
    /// A perpetual of the main exchange, or of the builder-deployed one that prefixes its coin.
    pub fn perpetual(coin: &str) -> Self {
        Self(match coin.split_once(':') {
            Some((venue, symbol)) => format!("{venue}:{}{PERPETUAL}", symbol.to_ascii_uppercase()),
            None => format!("{}{PERPETUAL}", coin.to_ascii_uppercase()),
        })
    }

    /// Anything else, as it is named.
    pub fn named(name: impl Into<String>) -> Self {
        Self(name.into())
    }

    /// Stands for the markets that have no line of their own.
    pub fn other() -> Self {
        Self("Other".to_owned())
    }

    /// The market without its kind: `BTC`, or `xyz:TSLA`.
    pub fn asset(&self) -> &str {
        self.0.strip_suffix(PERPETUAL).unwrap_or(&self.0)
    }

    /// The builder-deployed exchange it is on.
    pub fn venue(&self) -> Option<&str> {
        self.0.split_once(':').map(|(venue, _)| venue)
    }
}

impl fmt::Display for Market {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_market_tells_its_asset_and_exchange() {
        for (coin, shown, asset, venue) in [
            ("btc", "BTC-PERP", "BTC", None),
            ("kPEPE", "KPEPE-PERP", "KPEPE", None),
            ("xyz:tsla", "xyz:TSLA-PERP", "xyz:TSLA", Some("xyz")),
        ] {
            let market = Market::perpetual(coin);
            assert_eq!(market.to_string(), shown);
            assert_eq!((market.asset(), market.venue()), (asset, venue));
        }
        assert_eq!(Market::named("HYPE-USDC").asset(), "HYPE-USDC");
    }
}
