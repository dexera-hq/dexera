//! The contract of `GET /v1/portfolio`.

use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use super::{
    MAX_SEARCH_CHARS,
    amount::{PortfolioAmount as Amount, PortfolioPrice as Price, PortfolioQuantity as Quantity},
};
use crate::{clock::Timestamp, market::DataSource, schema::wire_enum, store::WalletId};

wire_enum!(PortfolioCurrency { Usd = "USD" });
wire_enum!(PortfolioSide { Long = "long", Short = "short" });

impl PortfolioSide {
    pub(super) fn of(short: bool) -> Self {
        if short { Self::Short } else { Self::Long }
    }
}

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
    Start = "start", Transfers = "transfers", Gains = "gains", Losses = "losses",
    Funding = "funding", Fees = "fees", Other = "other", End = "end"
});
wire_enum!(PortfolioContributionKind {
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
    /// Offset into the filtered closed trades, newest first.
    pub offset: u32,
    /// Open the page containing this exact closed trade in the selected wallet.
    pub at_trade: Option<u32>,
    /// One linked wallet; all of them without it.
    #[param(value_type = Option<WalletId>)]
    pub wallet: Option<WalletId>,
}

impl PortfolioQuery {
    pub(super) fn valid(&self) -> bool {
        (self.at_trade.is_none() || (self.wallet.is_some() && self.offset == 0))
            && self.search.chars().count() <= MAX_SEARCH_CHARS
            && !self.search.chars().any(char::is_control)
    }
}

/// A closed trade: a position from flat to flat.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioTrade {
    pub replay_ref: ReplayTradeRef,
    #[schema(max_length = 64)]
    pub id: String,
    #[schema(max_length = 64)]
    pub asset: String,
    pub side: PortfolioSide,
    pub quantity: Quantity,
    /// Absent when it was opened before the history that could be read.
    pub opened_at_ms: Option<Timestamp>,
    pub entry_price: Option<Price>,
    pub closed_at_ms: Timestamp,
    pub exit_price: Price,
    /// Gross result, fees and funding are absent unless the whole trade is known, and then so is
    /// its net result. Nothing stands in for what is not known.
    pub gross_pnl: Option<Amount>,
    pub fees: Option<Amount>,
    pub funding: Option<Amount>,
    pub net_pnl: Option<Amount>,
    pub liquidated: bool,
}

/// Identifies a recorded trade within an owned wallet for historical replay.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ReplayTradeRef {
    pub wallet: WalletId,
    pub number: u32,
}

/// An open position, as the venue reports it.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioPosition {
    #[schema(max_length = 64)]
    pub id: String,
    #[schema(max_length = 64)]
    pub asset: String,
    #[serde(skip)]
    pub market: String,
    pub side: PortfolioSide,
    pub quantity: Quantity,
    pub entry_price: Option<Price>,
    pub mark_price: Price,
    pub unrealized: Amount,
    pub notional: Amount,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioPoint {
    pub at_ms: Timestamp,
    pub equity: Amount,
    /// The venue's P&L since this curve's opening boundary, open positions included. Deposits and
    /// withdrawals are not part of it.
    pub pnl: Amount,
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
    pub realized: Amount,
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
pub struct PortfolioAssetSeries {
    pub asset: String,
    pub stats: PortfolioStatistics,
    #[schema(max_items = 366)]
    pub values: Vec<Amount>,
    pub flat: bool,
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
    /// Positive gross exposure only, ordered by instrument id. Both hedge legs are retained.
    #[schema(max_items = 256)]
    pub pairs: Vec<PortfolioPairExposure>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioContribution {
    /// The market's name, or the kind's.
    #[schema(max_length = 64)]
    pub id: String,
    pub kind: PortfolioContributionKind,
    pub value: Amount,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioMovement {
    pub kind: PortfolioMovementKind,
    pub value: Amount,
    pub from: Amount,
    pub to: Amount,
    #[schema(max_items = 101)]
    pub entries: Vec<PortfolioContribution>,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioSnapshot {
    /// Where the records come from. Simulated only in local development.
    pub source: DataSource,
    pub currency: PortfolioCurrency,
    #[schema(minimum = 4, maximum = 4)]
    pub calculation_version: u8,
    /// When the wallet read longest ago was read.
    pub observed_at_ms: Timestamp,
    pub available_from_ms: Option<Timestamp>,
    pub period: PortfolioPeriod,
    /// Oldest first; the last is now. Empty when there is nothing to show.
    #[schema(max_items = 366)]
    pub curve: Vec<PortfolioPoint>,
    /// How much equity moved. Absent when money moved in or out, like `max_drawdown_pct`.
    pub equity_change_pct: Option<f64>,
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
    pub closed_count: u32,
    pub matching_count: u32,
    pub trade_offset: u32,
    pub filtered_net: Amount,
    #[schema(max_items = 256)]
    pub positions: Vec<PortfolioPosition>,
    /// The assets with the most closed trades, with alphabetical ties.
    #[schema(max_items = 8)]
    pub assets: Vec<PortfolioAssetSeries>,
    pub exposure: PortfolioExposure,
    #[schema(max_items = 8)]
    pub movements: Vec<PortfolioMovement>,
    pub fees_to_gains_pct: Option<f64>,
    pub wallets: PortfolioWallets,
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

/// What the figures rest on: what was read of the linked wallets, what was not, and how it compares
/// with the venue.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct PortfolioWallets {
    /// Wallets these figures are about.
    pub included: u32,
    /// Wallets nothing was read of yet; no figure includes them.
    pub unread: u32,
    /// True when every event of the period was read and has a value in dollars.
    pub covered: bool,
    /// Trades are known from here on. Absent while nothing was read.
    pub trades_from_ms: Option<Timestamp>,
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
