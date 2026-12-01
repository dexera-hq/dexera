//! What the wallets hold now, as the venue says it.

use std::collections::BTreeMap;

use super::{
    PortfolioError,
    amount::{PortfolioAmount as Amount, balance, cents, price, quantity},
    models::{
        PortfolioBalance, PortfolioExposure, PortfolioPairExposure, PortfolioPosition,
        PortfolioSide,
    },
    trades::trade_id,
};
use crate::wallets::{
    ledger::{MAX_BALANCES, MAX_POSITIONS},
    store::ReadWallet,
    units::Fixed,
};

/// Open positions, the largest first.
pub(super) fn positions(wallets: &[ReadWallet]) -> Result<Vec<PortfolioPosition>, PortfolioError> {
    let mut positions = Vec::new();
    for ReadWallet { wallet, ledger } in wallets {
        for position in &ledger.holdings.positions {
            let size = position.size.abs()?;
            let mark = position.value.over(size)?.map(price).transpose()?;
            positions.push(PortfolioPosition {
                // A wallet has one position a market, so its place among them tells it apart.
                id: format!("{}-{}", trade_id(wallet.id, 0), positions.len()),
                asset: position.market.asset().to_owned(),
                market: position.market.to_string(),
                side: PortfolioSide::of(position.size.sign() < 0),
                quantity: quantity(size)?,
                entry_price: position.entry_price.map(price).transpose()?,
                mark_price: mark.unwrap_or_default(),
                unrealized: cents(position.unrealized)?,
                notional: cents(position.value)?,
            });
        }
    }
    positions.sort_by(|a, b| b.notional.cmp(&a.notional).then_with(|| a.id.cmp(&b.id)));
    Ok(positions)
}

/// The wallets' spot tokens together, the most valuable first.
pub(super) fn balances(wallets: &[ReadWallet]) -> Result<Vec<PortfolioBalance>, PortfolioError> {
    let mut tokens: BTreeMap<&str, (Fixed, Option<Fixed>)> = BTreeMap::new();
    for held in wallets
        .iter()
        .flat_map(|read| &read.ledger.holdings.balances)
    {
        let (total, value) = tokens
            .entry(&held.token)
            .or_insert((Fixed::ZERO, Some(Fixed::ZERO)));
        *total = total.plus(held.total)?;
        // Unknown when any part of it is.
        *value = match (*value, held.value) {
            (Some(a), Some(b)) => Some(a.plus(b)?),
            _ => None,
        };
    }
    let mut list: Vec<_> = tokens.into_iter().collect();
    list.sort_by_key(|(_, (_, value))| std::cmp::Reverse(*value));
    list.truncate(MAX_BALANCES);
    list.into_iter()
        .map(|(token, (total, value))| {
            Ok(PortfolioBalance {
                token: token.to_owned(),
                total: balance(total)?.decimal(),
                value: value.map(cents).transpose()?,
            })
        })
        .collect()
}

/// How much of `whole` a part is, in percent.
fn share(part: Amount, whole: Amount) -> f64 {
    if whole == Amount::ZERO {
        0.0
    } else {
        part.units() as f64 / whole.units() as f64 * 100.0
    }
}

/// How much is open, long and short, together and by market.
pub(super) fn exposure(
    positions: &[PortfolioPosition],
) -> Result<PortfolioExposure, PortfolioError> {
    let mut sides: BTreeMap<&str, (Amount, Amount)> = BTreeMap::new();
    for position in positions {
        let (long, short) = sides.entry(&position.market).or_default();
        let side = match position.side {
            PortfolioSide::Long => long,
            PortfolioSide::Short => short,
        };
        *side = side.checked_add(position.notional)?;
    }
    let long = Amount::sum(sides.values().map(|(long, _)| *long))?;
    let short = Amount::sum(sides.values().map(|(_, short)| *short))?;
    let gross = long.checked_add(short)?;
    let mut pairs = Vec::new();
    for (market, (long, short)) in sides {
        let pair = PortfolioPairExposure {
            instrument: market.to_owned(),
            long,
            short,
            gross: long.checked_add(short)?,
            net: long.checked_sub(short)?,
            share_pct: share(long.checked_add(short)?, gross),
        };
        if pair.gross.units() > 0 {
            pairs.push(pair);
        }
    }
    pairs.truncate(MAX_POSITIONS);
    Ok(PortfolioExposure {
        long,
        short,
        gross,
        net: long.checked_sub(short)?,
        pairs,
    })
}
