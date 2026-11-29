//! Which of Hyperliquid's icons is a market's.
//!
//! A perpetual's coin is unique and names its icon. A spot token's name is not enough: anyone can
//! deploy one, and Hyperliquid's app renames some. The spot token `PUMP` is not Pump.fun, while
//! `PUMP_spot` is the icon of Unit's `UPUMP`. Spot icons are therefore listed by the pair's coin,
//! which never changes hands; a pair not listed here has none.

use super::catalog::Entry;
use crate::market::InstrumentKind;

/// Perpetuals on a thousand tokens, whose icon is the token's. A `k` is not removed from a coin
/// that is not listed here.
const THOUSANDS: [(&str, &str); 8] = [
    ("kBONK", "BONK"),
    ("kCAT", "CAT"),
    ("kDOGS", "DOGS"),
    ("kFLOKI", "FLOKI"),
    ("kLUNC", "LUNC"),
    ("kNEIRO", "NEIRO"),
    ("kPEPE", "PEPE"),
    ("kSHIB", "SHIB"),
];

/// A spot pair's icon, checked on 2026-11-29 against the names Hyperliquid's app gives token
/// indexes, the tokens' full names and, for wrapped tokens, the underlying's price.
const SPOT: [(&str, &str); 25] = [
    ("PURR/USDC", "PURR_spot"),
    ("@107", "HYPE_spot"),
    ("@142", "BTC_spot"),
    ("@151", "ETH_spot"),
    ("@156", "SOL_spot"),
    ("@162", "FARTCOIN_spot"),
    ("@166", "USDT_spot"),
    ("@182", "XAUT_spot"),
    ("@184", "PENGU_spot"),
    ("@188", "PUMP_spot"),
    ("@193", "SPX_spot"),
    ("@206", "ENA_spot"),
    ("@210", "XPL_spot"),
    ("@214", "MNT_spot"),
    ("@228", "2Z_spot"),
    ("@243", "MON_spot"),
    ("@256", "SEDA_spot"),
    ("@272", "ZEC_spot"),
    ("@305", "BASED_spot"),
    ("@334", "KNTQ_spot"),
    ("@335", "HPL_spot"),
    ("@496", "NEAR_spot"),
    ("@700", "DRV_spot"),
    ("@719", "TREAD_spot"),
    ("@1059", "TBC_spot"),
];

/// The icon's file name without its extension, or None for a market without one.
pub(super) fn name(entry: &Entry) -> Option<&str> {
    let coin = entry.coin.as_str();
    match entry.instrument.kind {
        InstrumentKind::Perpetual => listed(&THOUSANDS, coin).or_else(|| {
            // The name becomes part of a URL.
            let plain = !coin.is_empty() && coin.bytes().all(|byte| byte.is_ascii_alphanumeric());
            plain.then_some(coin)
        }),
        InstrumentKind::Spot => listed(&SPOT, coin),
    }
}

fn listed(table: &'static [(&str, &str)], coin: &str) -> Option<&'static str> {
    table
        .iter()
        .find(|(listed, _)| *listed == coin)
        .map(|(_, name)| *name)
}
