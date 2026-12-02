//! Current wallet positions, open orders and margin health for the terminal workspace.
//!
//! Reads directly from the authenticated account's stored wallet ledgers without making live
//! venue requests (`READ` limit class). Nothing here can place, modify or cancel an order.

use axum::{Json, extract::State, http::HeaderMap};
use serde::Serialize;
use utoipa::ToSchema;

use super::{
    WalletName,
    ledger::{MAX_OPEN_ORDERS, MAX_POSITIONS, MarginSummary, OpenOrder, OrderKind, Position},
    store::StoredLedger,
    unavailable,
    units::Fixed,
};
use crate::{
    AppState, auth,
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    market::DataSource,
    portfolio::{
        PortfolioSide,
        amount::{
            PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity,
            cents, price, quantity,
        },
    },
    schema::wire_enum,
    store::WalletId,
};

/// Maximum positions returned across all five linked wallets.
pub const MAX_WALLET_POSITIONS: usize = MAX_POSITIONS * super::MAX_WALLETS as usize;
/// Maximum open orders returned across all five linked wallets.
pub const MAX_WALLET_ORDERS: usize = MAX_OPEN_ORDERS * super::MAX_WALLETS as usize;

wire_enum!(
    /// Side of an open order resting on the venue.
    WalletOrderSide {
        Buy = "buy",
        Sell = "sell",
    }
);

/// Margin health of one linked wallet's perpetual clearinghouse account.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WalletMarginHealth {
    pub wallet_id: WalletId,
    pub wallet_name: WalletName,
    pub account_value: Amount,
    pub margin_used: Amount,
    pub total_notional: Amount,
    pub withdrawable: Amount,
    /// `margin_used / account_value` in percent; absent when account value is not positive.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub margin_ratio_pct: Option<f64>,
    /// `total_notional / account_value` as a multiple (e.g. `2.5` for `2.5x`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_leverage: Option<f64>,
    pub as_of_ms: Timestamp,
}

/// An open perpetual position of one linked wallet, enriched for terminal display and chart lines.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WalletPosition {
    pub wallet_id: WalletId,
    pub wallet_name: WalletName,
    /// Market identifier, e.g. `BTC-PERP` or `xyz:TSLA-PERP`.
    #[schema(max_length = 64)]
    pub market: String,
    pub side: PortfolioSide,
    pub quantity: Quantity,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_price: Option<Price>,
    pub mark_price: Price,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub liquidation_price: Option<Price>,
    pub notional: Amount,
    pub unrealized_pnl: Amount,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub margin_used: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub funding_since_open: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(minimum = 1)]
    pub leverage: Option<u32>,
    pub isolated: bool,
    /// Return on equity in percent (e.g. `12.5` for `+12.5%`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roe_pct: Option<f64>,
}

/// An open resting or trigger order of one linked wallet.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WalletOpenOrder {
    pub wallet_id: WalletId,
    pub wallet_name: WalletName,
    /// Venue order id, as a decimal string.
    #[schema(max_length = 32)]
    pub id: String,
    #[schema(max_length = 64)]
    pub market: String,
    pub side: WalletOrderSide,
    pub kind: OrderKind,
    pub price: Price,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trigger_price: Option<Price>,
    pub quantity: Quantity,
    pub reduce_only: bool,
    pub placed_at_ms: Timestamp,
}

/// Current positions, open orders and margin health across all of the account's linked wallets.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct WalletHoldingsSnapshot {
    #[schema(max_items = 5)]
    pub wallets: Vec<WalletMarginHealth>,
    #[schema(max_items = 1280)]
    pub positions: Vec<WalletPosition>,
    #[schema(max_items = 500)]
    pub orders: Vec<WalletOpenOrder>,
    /// Where the wallet records came from; absent when no wallet has been synced yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<DataSource>,
    /// Oldest `as_of_ms` across synced wallets, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub as_of_ms: Option<Timestamp>,
}

fn ratio_pct(numerator: Fixed, denominator: Fixed) -> Option<f64> {
    if denominator.units() <= 0 {
        return None;
    }
    let ratio = (numerator.units() as f64 / denominator.units() as f64) * 100.0;
    ratio.is_finite().then_some(ratio)
}

fn multiple(numerator: Fixed, denominator: Fixed) -> Option<f64> {
    if denominator.units() <= 0 {
        return None;
    }
    let ratio = numerator.units().unsigned_abs() as f64 / denominator.units() as f64;
    ratio.is_finite().then_some(ratio)
}

fn margin_health(
    stored: &StoredLedger,
    margin: MarginSummary,
    as_of_ms: Timestamp,
) -> Option<WalletMarginHealth> {
    Some(WalletMarginHealth {
        wallet_id: stored.wallet.id,
        wallet_name: stored.wallet.name.clone(),
        account_value: cents(margin.account_value).ok()?,
        margin_used: cents(margin.total_margin_used).ok()?,
        total_notional: cents(margin.total_notional).ok()?,
        withdrawable: cents(margin.withdrawable).ok()?,
        margin_ratio_pct: ratio_pct(margin.total_margin_used, margin.account_value),
        account_leverage: multiple(margin.total_notional, margin.account_value),
        as_of_ms,
    })
}

fn wallet_position(stored: &StoredLedger, position: &Position) -> Option<WalletPosition> {
    if position.size.sign() == 0 {
        return None;
    }
    let mark = position.value.over(position.size.abs().ok()?).ok()??;
    let roe_pct = position
        .return_on_equity
        .map(|roe| (roe.units() as f64 / Fixed::SCALE as f64) * 100.0)
        .filter(|value| value.is_finite())
        .or_else(|| {
            position
                .margin_used
                .and_then(|used| ratio_pct(position.unrealized, used))
        });
    Some(WalletPosition {
        wallet_id: stored.wallet.id,
        wallet_name: stored.wallet.name.clone(),
        market: position.market.to_string(),
        side: if position.size.sign() < 0 {
            PortfolioSide::Short
        } else {
            PortfolioSide::Long
        },
        quantity: quantity(position.size).ok()?,
        entry_price: position.entry_price.and_then(|entry| price(entry).ok()),
        mark_price: price(mark).ok()?,
        liquidation_price: position.liquidation_price.and_then(|liq| price(liq).ok()),
        notional: cents(position.value.abs().ok()?).ok()?,
        unrealized_pnl: cents(position.unrealized).ok()?,
        margin_used: position.margin_used.and_then(|used| cents(used).ok()),
        funding_since_open: position
            .funding_since_open
            .and_then(|funding| cents(funding).ok()),
        leverage: position.leverage,
        isolated: position.isolated,
        roe_pct,
    })
}

fn wallet_order(stored: &StoredLedger, order: &OpenOrder) -> Option<WalletOpenOrder> {
    Some(WalletOpenOrder {
        wallet_id: stored.wallet.id,
        wallet_name: stored.wallet.name.clone(),
        id: order.id.to_string(),
        market: order.market.to_string(),
        side: if order.buy {
            WalletOrderSide::Buy
        } else {
            WalletOrderSide::Sell
        },
        kind: order.kind,
        price: price(order.price).ok()?,
        trigger_price: order.trigger_price.and_then(|px| price(px).ok()),
        quantity: quantity(order.size).ok()?,
        reduce_only: order.reduce_only,
        placed_at_ms: order.placed_at,
    })
}

pub(crate) fn build_snapshot(
    ledgers: &[StoredLedger],
    source_of: impl Fn(&StoredLedger) -> Option<DataSource>,
) -> WalletHoldingsSnapshot {
    let mut wallets = Vec::new();
    let mut positions = Vec::new();
    let mut orders = Vec::new();
    let mut source = None;
    let mut as_of_ms: Option<Timestamp> = None;

    for stored in ledgers {
        let Some(ledger) = &stored.ledger else {
            continue;
        };
        let holdings = &ledger.holdings;
        as_of_ms = Some(as_of_ms.map_or(holdings.at, |current| current.min(holdings.at)));
        if let Some(wallet_source) = source_of(stored) {
            source = Some(match source {
                Some(DataSource::Simulated) | None => wallet_source,
                Some(DataSource::Hyperliquid) => DataSource::Hyperliquid,
            });
        }
        if let Some(margin) = holdings.margin
            && let Some(health) = margin_health(stored, margin, holdings.at)
        {
            wallets.push(health);
        }
        for position in &holdings.positions {
            if let Some(mapped) = wallet_position(stored, position) {
                positions.push(mapped);
            }
        }
        for order in &holdings.orders {
            if let Some(mapped) = wallet_order(stored, order) {
                orders.push(mapped);
            }
        }
    }

    positions.sort_by(|a, b| {
        b.notional
            .cmp(&a.notional)
            .then_with(|| a.market.cmp(&b.market))
    });
    positions.truncate(MAX_WALLET_POSITIONS);

    orders.sort_by(|a, b| {
        b.placed_at_ms
            .cmp(&a.placed_at_ms)
            .then_with(|| a.market.cmp(&b.market))
    });
    orders.truncate(MAX_WALLET_ORDERS);

    WalletHoldingsSnapshot {
        wallets,
        positions,
        orders,
        source,
        as_of_ms,
    }
}

/// Returns current open positions, open orders and margin health across the account's linked
/// wallets, read from stored wallet documents.
#[utoipa::path(
    get,
    path = "/v1/wallets/positions",
    tag = "wallets",
    security(("session" = [])),
    responses(
        (status = 200, description = "Current positions, open orders and margin health", body = WalletHoldingsSnapshot),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Wallets are unavailable", body = ErrorResponse)
    )
)]
pub async fn wallet_positions(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<WalletHoldingsSnapshot>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let services = state.wallets()?;
    let ledgers = services.store.ledgers(owner).await.map_err(unavailable)?;
    let snapshot = build_snapshot(&ledgers, |stored| {
        services
            .venue
            .as_ref()
            .map(|venue| venue.source(&stored.wallet.address))
    });
    Ok(Json(snapshot))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_contract_states_the_wallet_holdings_limits() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        let props = &document["components"]["schemas"]["WalletHoldingsSnapshot"]["properties"];
        assert_eq!(props["wallets"]["maxItems"], crate::wallets::MAX_WALLETS);
        assert_eq!(props["positions"]["maxItems"], MAX_WALLET_POSITIONS);
        assert_eq!(props["orders"]["maxItems"], MAX_WALLET_ORDERS);
    }
}
