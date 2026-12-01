use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use super::amount::{
    PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity,
};
use crate::{
    clock::Timestamp,
    market::{DataSource, InstrumentId},
    schema::wire_enum,
    store::WalletId,
};

wire_enum!(PortfolioSource { Simulated = "simulated", Hyperliquid = "hyperliquid" });
wire_enum!(PortfolioCurrency { Usd = "USD" });
wire_enum!(PortfolioSide { Long = "long", Short = "short" });
wire_enum!(
    #[derive(Default)]
    PortfolioPeriod {
        Week = "7d",
        #[default]
        Month = "30d",
        All = "all"
    }
);
wire_enum!(
    #[derive(Default)]
    PortfolioOutcome {
        #[default]
        All = "all",
        Wins = "wins",
        Losses = "losses"
    }
);
wire_enum!(PortfolioMovementKind {
    Start = "start", Gains = "gains", Unrealized = "unrealized",
    Losses = "losses", Fees = "fees", Transfers = "transfers", Funding = "funding",
    Other = "other", End = "end"
});
wire_enum!(PortfolioContributionKind {
    Cash = "cash", OpenPnl = "open_pnl", ClosedTrade = "closed_trade",
    ReleasedPnl = "released_pnl", ChangedPnl = "changed_pnl",
    EntryFee = "entry_fee", ExitFee = "exit_fee", BothFees = "both_fees",
    Account = "account", Transfers = "transfers", Market = "market", Remainder = "remainder"
});

#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
#[serde(default, deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct PortfolioQuery {
    pub period: PortfolioPeriod,
    #[param(max_length = 100)]
    pub search: String,
    pub side: Option<PortfolioSide>,
    pub outcome: PortfolioOutcome,
    /// One linked wallet; all of them without it.
    #[param(value_type = Option<WalletId>)]
    pub wallet: Option<WalletId>,
}

/// Provider-normalized execution record. No future exit is exposed before it happens.
#[derive(Debug, Clone)]
pub struct TradeRecord {
    pub id: String,
    pub asset: String,
    pub instrument: InstrumentId,
    pub side: PortfolioSide,
    pub quantity: Quantity,
    pub entry_at: Timestamp,
    pub entry_price: Price,
    pub entry_fee: Amount,
    pub exit: Option<PortfolioExit>,
    pub note: String,
}

#[derive(Debug, Clone)]
pub struct MarkObservation {
    pub at: Timestamp,
    pub prices: BTreeMap<String, Price>,
}

/// Where the records' prices come from. Positions can be simulated while prices are real.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ToSchema)]
pub struct PortfolioPrices {
    pub source: DataSource,
    /// When the latest marks were read.
    pub as_of_ms: Timestamp,
    /// True when the latest marks are older than a minute, or stand in for a provider that
    /// could not be read.
    pub stale: bool,
}

/// Cash already includes every entry/exit paid at or before the first observation. Records
/// include positions carried into that boundary, but no exits at or before it.
#[derive(Debug, Clone)]
pub struct PortfolioRecords {
    pub source: PortfolioSource,
    pub prices: PortfolioPrices,
    pub opening_cash: Amount,
    pub observations: Vec<MarkObservation>,
    pub trades: Vec<TradeRecord>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioExit {
    pub at_ms: Timestamp,
    pub price: Price,
    /// Absent when only the trade's total is known.
    pub fee: Option<Amount>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioTrade {
    #[schema(max_length = 64)]
    pub id: String,
    #[schema(max_length = 64)]
    pub asset: String,
    #[schema(max_length = 64)]
    pub instrument: String,
    pub side: PortfolioSide,
    pub quantity: Quantity,
    /// Absent when it was opened before the history that could be read.
    pub entry_at_ms: Option<Timestamp>,
    pub entry_price: Option<Price>,
    pub entry_fee: Option<Amount>,
    pub exit: Option<PortfolioExit>,
    #[schema(max_length = 400)]
    pub note: String,
    /// Gross result, fees and funding are absent unless the whole trade is known, and then so is
    /// its net result. Nothing stands in for what is not known.
    pub gross_pnl: Option<Amount>,
    pub net_pnl: Option<Amount>,
    pub fees: Option<Amount>,
    pub funding: Option<Amount>,
    pub liquidated: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioPosition {
    pub trade: PortfolioTrade,
    pub mark_price: Price,
    pub unrealized: Amount,
    pub notional: Amount,
    pub leverage: Option<u32>,
    pub liquidation_price: Option<Price>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioPoint {
    pub at_ms: Timestamp,
    pub cash: Option<Amount>,
    pub equity: Amount,
    pub unrealized: Option<Amount>,
    /// The venue's P&L since this curve's opening boundary, open positions included. Deposits and
    /// withdrawals are not part of it.
    pub pnl: Option<Amount>,
    /// Net closed P&L since this curve's opening boundary; its first point is zero. Absent when the
    /// period is not wholly known.
    pub realized: Option<Amount>,
    /// Absent when money moved in or out, which would read as profit or loss.
    pub drawdown_pct: Option<f64>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioStatistics {
    pub count: u32,
    pub wins: u32,
    pub losses: u32,
    pub winning: Amount,
    pub losing: Amount,
    pub realized: Amount,
    pub gross_wins: Amount,
    pub gross_losses: Amount,
    pub fees: Amount,
    pub win_rate: Option<f64>,
    pub profit_factor: Option<f64>,
    pub average: Option<Amount>,
    pub average_win: Option<Amount>,
    pub average_loss: Option<Amount>,
    pub payoff: Option<f64>,
    pub holding_days: Option<f64>,
    pub best: Option<Amount>,
    pub worst: Option<Amount>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioChanges {
    pub equity: Option<f64>,
    pub realized: Option<f64>,
    pub unrealized: Option<f64>,
    /// Percentage points; the other fields are percentages.
    pub drawdown: Option<f64>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioAssetSeries {
    pub asset: String,
    pub stats: PortfolioStatistics,
    #[schema(max_items = 366)]
    pub values: Vec<Amount>,
    pub change_pct: Option<f64>,
    pub flat: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioAssetExposure {
    pub asset: String,
    pub notional: Amount,
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioPairExposure {
    #[schema(max_length = 64)]
    pub instrument: String,
    pub long: Amount,
    pub short: Amount,
    pub gross: Amount,
    pub net: Amount,
    /// Share of the entire portfolio's gross open notional, not its equity or net exposure.
    pub share_pct: f64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioExposure {
    pub long: Amount,
    pub short: Amount,
    pub gross: Amount,
    pub net: Amount,
    #[schema(max_items = 256)]
    pub assets: Vec<PortfolioAssetExposure>,
    /// Positive gross exposure only, ordered by instrument id. Both hedge legs are retained.
    #[schema(max_items = 256)]
    pub pairs: Vec<PortfolioPairExposure>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioContribution {
    pub id: String,
    pub kind: PortfolioContributionKind,
    /// References a record in `trades`; absent for balance components and markets.
    pub trade_id: Option<String>,
    pub value: Amount,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioMovement {
    pub kind: PortfolioMovementKind,
    pub value: Amount,
    pub from: Amount,
    pub to: Amount,
    #[schema(max_items = 512)]
    pub entries: Vec<PortfolioContribution>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioInsights {
    pub fees_to_gains_pct: Option<f64>,
    pub unrealized_share_pct: Option<f64>,
    pub change: Amount,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioSnapshot {
    pub source: PortfolioSource,
    pub prices: PortfolioPrices,
    pub currency: PortfolioCurrency,
    #[schema(minimum = 2, maximum = 2)]
    pub calculation_version: u8,
    pub observed_at_ms: Timestamp,
    pub available_from_ms: Option<Timestamp>,
    pub period: PortfolioPeriod,
    pub current: Option<PortfolioPoint>,
    #[schema(max_items = 366)]
    pub curve: Vec<PortfolioPoint>,
    /// Absent unless the preceding complete window is available. All-history has none.
    #[schema(max_items = 366)]
    pub previous: Option<Vec<PortfolioPoint>>,
    pub changes: PortfolioChanges,
    pub max_drawdown_pct: Option<f64>,
    /// Absent when the period's trades are not wholly known.
    pub stats: Option<PortfolioStatistics>,
    #[schema(max_items = 1000)]
    pub trades: Vec<PortfolioTrade>,
    /// Closed records in the selected period, unaffected by history filters.
    #[schema(max_items = 500)]
    pub closed_ids: Vec<String>,
    #[schema(max_items = 500)]
    pub filtered_ids: Vec<String>,
    pub filtered_net: Amount,
    #[schema(max_items = 256)]
    pub positions: Vec<PortfolioPosition>,
    #[schema(max_items = 32)]
    pub assets: Vec<PortfolioAssetSeries>,
    /// Up to eight assets, selected by closed-trade count with alphabetical ties.
    #[schema(max_items = 8)]
    pub visible_assets: Vec<String>,
    pub exposure: PortfolioExposure,
    #[schema(max_items = 8)]
    pub movements: Vec<PortfolioMovement>,
    pub insights: PortfolioInsights,
    /// What the figures of linked wallets rest on. Absent for the demo.
    pub wallets: Option<PortfolioWallets>,
}

/// A spot balance as the venue reports it.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioBalance {
    #[schema(max_length = 64)]
    pub token: String,
    #[schema(max_length = 32)]
    pub total: String,
    /// Absent when the venue has no dollar price for the token.
    pub value: Option<Amount>,
}

/// What was read of the linked wallets, what was not, and how it compares with the venue.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioWallets {
    /// Wallets these figures are about.
    pub included: u32,
    /// Wallets nothing was read of yet; no figure includes them.
    pub unread: u32,
    /// True when every event of the period was read and has a value in dollars.
    pub covered: bool,
    /// Trades are known from here on.
    pub trades_from_ms: Timestamp,
    /// Trades of the period whose opening or costs are unknown: in the list, in no statistic.
    pub partial_trades: u32,
    /// True when the list holds only the newest trades of the period.
    pub trades_cut: bool,
    /// Deposits less withdrawals in the period. Absent when unknown.
    pub transfers: Option<Amount>,
    /// How far the venue's change in equity is from its P&L and the transfers read. Zero agrees.
    pub difference: Option<Amount>,
    /// Markets whose position, rebuilt from fills, differs from the venue's. Absent while reading.
    pub position_differences: Option<u32>,
    /// Vault deposits, in equity. Absent when the venue did not say.
    pub vaults: Option<Amount>,
    /// Sub-accounts, in no figure. Absent when the venue did not say.
    pub sub_accounts: Option<u32>,
    #[schema(max_items = 100)]
    pub balances: Vec<PortfolioBalance>,
}
