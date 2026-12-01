//! Wallets people link to their account, read-only (ADR 0018). Dexera learns an address and a
//! signature over a plain message that proves it, and nothing else: there is no transaction, order,
//! approval, agent key or private key here, and linking never signs anyone in.

pub mod ledger;
#[cfg(test)]
mod ledger_tests;
pub mod ownership;
pub mod sql;
pub mod store;
pub mod sync;
pub mod units;
pub mod venue;

use std::{sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState, auth,
    clock::{DAY, Timestamp},
    error::{ApiError, ErrorResponse},
    limits::{Action, Exact, Limit, Window},
    schema::{self, named_schema},
    store::{ChallengeId, StoreError, StoreResult, WalletId},
};
use ledger::Ledger;
use ownership::{OwnershipMessage, ProofError, SiteOrigin, WalletAddress};
use store::{Challenge, Linked, StoredLedger, WalletRecord, WalletStore};
use venue::{VenueError, WalletVenue};

/// Wallets one account may link.
pub const MAX_WALLETS: u32 = 5;
pub const MAX_NAME_CHARS: usize = 40;
/// How long a message may wait for its signature: finding a hardware wallet, and no longer.
pub const CHALLENGE_TTL: Duration = Duration::from_secs(5 * 60);
/// Chain ids are whole numbers JavaScript can hold.
const MAX_CHAIN_ID: u64 = (1 << 53) - 1;

pub struct WalletServices {
    pub store: Arc<dyn WalletStore>,
    /// The site people sign on. Without it nothing can be linked.
    pub site: Option<SiteOrigin>,
    /// The venue wallets are read from. Without it they can be linked and not read.
    pub venue: Option<Arc<dyn WalletVenue>>,
}

named_schema!(
    WalletId,
    schema::string().pattern(Some(schema::UUID_PATTERN))
);
named_schema!(
    ChallengeId,
    schema::string().pattern(Some(schema::UUID_PATTERN))
);

fn unavailable(_: StoreError) -> ApiError {
    ApiError::WalletsUnavailable
}

impl From<ProofError> for ApiError {
    fn from(error: ProofError) -> Self {
        match error {
            ProofError::Contract => Self::ContractWallet,
            ProofError::Invalid => Self::InvalidSignature,
            ProofError::Mismatch => Self::WalletMismatch,
        }
    }
}

/// A linked wallet, as only its owner sees it.
#[derive(Debug, Serialize, ToSchema)]
pub struct Wallet {
    pub id: WalletId,
    pub address: WalletAddress,
    #[schema(min_length = 1, max_length = 40)]
    pub name: String,
    pub linked_at_ms: Timestamp,
    /// When ownership was last proved.
    pub verified_at_ms: Timestamp,
    /// How far reading it got. Absent before its first step.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync: Option<WalletSync>,
}

impl From<StoredLedger> for Wallet {
    fn from(StoredLedger { wallet, ledger, .. }: StoredLedger) -> Self {
        Self {
            sync: ledger.as_ref().map(WalletSync::from),
            id: wallet.id,
            address: wallet.address,
            name: wallet.name,
            linked_at_ms: wallet.linked_at,
            verified_at_ms: wallet.verified_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct WalletList {
    /// Oldest first.
    #[schema(max_items = 5)]
    pub wallets: Vec<Wallet>,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct WalletChallengeRequest {
    /// The address the wallet gave.
    #[schema(value_type = WalletAddress)]
    pub address: String,
    /// The chain the wallet is on. An address is the same on each, so any is accepted.
    #[schema(minimum = 1, maximum = 9007199254740991_i64)]
    pub chain_id: u64,
}

/// What to ask the wallet to sign, exactly as it is.
#[derive(Serialize, ToSchema)]
pub struct WalletChallenge {
    pub id: ChallengeId,
    /// An EIP-4361 message. It says it moves no funds and grants no permission.
    #[schema(max_length = 2000)]
    pub message: String,
    pub expires_at_ms: Timestamp,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct WalletLinkRequest {
    pub challenge: ChallengeId,
    /// What `personal_sign` answered, in hexadecimal.
    #[schema(max_length = 3000, pattern = "^0x[0-9a-fA-F]*$")]
    pub signature: String,
    #[schema(min_length = 1, max_length = 40)]
    pub name: String,
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct WalletRename {
    #[schema(min_length = 1, max_length = 40)]
    pub name: String,
}

fn wallet_name(value: &str) -> Result<&str, ApiError> {
    let name = value.trim();
    let valid = !name.is_empty()
        && name.chars().count() <= MAX_NAME_CHARS
        && !name.chars().any(char::is_control);
    if valid {
        Ok(name)
    } else {
        Err(ApiError::InvalidWalletName)
    }
}

fn wallet_id(value: &str) -> Result<WalletId, ApiError> {
    WalletId::parse(value).ok_or(ApiError::UnknownWallet)
}

/// The account's linked wallets.
#[utoipa::path(get, path = "/v1/wallets", tag = "wallets", security(("session" = [])),
    responses((status = 200, body = WalletList), (status = 401, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn list_wallets(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<WalletList>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let wallets = state.wallets()?.store.ledgers(owner).await;
    Ok(Json(WalletList {
        wallets: wallets
            .map_err(unavailable)?
            .into_iter()
            .map(Wallet::from)
            .collect(),
    }))
}

/// Writes the message a wallet signs to prove its address: for this account, address, chain, site
/// and purpose, once, within five minutes. A new one replaces the account's earlier one.
#[utoipa::path(post, path = "/v1/wallets/challenges", tag = "wallets", security(("session" = [])),
    request_body = WalletChallengeRequest,
    responses((status = 201, body = WalletChallenge), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn create_wallet_challenge(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WalletChallengeRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<WalletChallenge>), ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let address = WalletAddress::parse(&body.address).ok_or(ApiError::InvalidWallet)?;
    if !(1..=MAX_CHAIN_ID).contains(&body.chain_id) {
        return Err(ApiError::InvalidRequest);
    }
    let services = state.wallets()?;
    let site = services.site.as_ref().ok_or(ApiError::WalletsUnavailable)?;
    let now = state.services()?.clock.now();
    let id = ChallengeId::new();
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce)?;
    let message = OwnershipMessage {
        site,
        address: &address,
        account: account
            .username
            .as_ref()
            .map_or("you use", |name| name.as_str()),
        chain_id: body.chain_id,
        nonce: &hex::encode(nonce),
        issued_at: now,
        expires_at: now + CHALLENGE_TTL,
    }
    .text();
    let challenge = Challenge {
        id,
        owner: account.id,
        address,
        message,
        created_at: now,
        expires_at: now + CHALLENGE_TTL,
    };
    services
        .store
        .create_challenge(&challenge, Window::new(Exact::ProveWallet, now))
        .await
        .map_err(unavailable)?
        .admitted(now)?;
    Ok((
        StatusCode::CREATED,
        Json(WalletChallenge {
            id,
            message: challenge.message,
            expires_at_ms: challenge.expires_at,
        }),
    ))
}

/// Links the wallet that signed the message. Each message is spent by the first attempt, right or
/// wrong. An address the account already has is confirmed and keeps its name.
#[utoipa::path(post, path = "/v1/wallets", tag = "wallets", security(("session" = [])),
    request_body = WalletLinkRequest,
    responses((status = 201, body = Wallet), (status = 400, description = "Malformed request, signature or name", body = ErrorResponse),
        (status = 401, body = ErrorResponse), (status = 403, description = "Signed by another address", body = ErrorResponse),
        (status = 409, description = "The account has the most wallets allowed", body = ErrorResponse),
        (status = 410, description = "The message expired, was used or is not this account's", body = ErrorResponse),
        (status = 422, description = "A contract wallet, which is not supported", body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn link_wallet(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WalletLinkRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<Wallet>), ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let name = wallet_name(&body.name)?;
    let store = &state.wallets()?.store;
    let now = state.services()?.clock.now();
    let challenge = store
        .take_challenge(owner, body.challenge, now)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::WalletChallengeExpired)?;
    ownership::verify(&challenge.address, &challenge.message, &body.signature)?;
    let wallet = WalletRecord {
        id: WalletId::new(),
        address: challenge.address,
        name: name.to_owned(),
        linked_at: now,
        verified_at: now,
    };
    match store.link(owner, &wallet).await.map_err(unavailable)? {
        Linked::Created(wallet) => {
            let stored = StoredLedger {
                wallet,
                revision: 0,
                ledger: None,
            };
            Ok((StatusCode::CREATED, Json(stored.into())))
        }
        Linked::Confirmed(wallet) => {
            let stored = store
                .ledger(owner, wallet.id)
                .await
                .map_err(unavailable)?
                .ok_or(ApiError::UnknownWallet)?;
            Ok((StatusCode::CREATED, Json(stored.into())))
        }
        Linked::Full => Err(ApiError::WalletLimitReached),
    }
}

#[utoipa::path(patch, path = "/v1/wallets/{wallet}", tag = "wallets", security(("session" = [])),
    params(("wallet" = WalletId, Path)), request_body = WalletRename,
    responses((status = 204), (status = 400, body = ErrorResponse), (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn rename_wallet(
    Path(wallet): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WalletRename>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = wallet_id(&wallet)?;
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let name = wallet_name(&body.name)?;
    let renamed = state.wallets()?.store.rename(owner, id, name).await;
    found(renamed)
}

/// Disconnects the wallet and deletes everything stored for it, at once.
#[utoipa::path(delete, path = "/v1/wallets/{wallet}", tag = "wallets", security(("session" = [])),
    params(("wallet" = WalletId, Path)),
    responses((status = 204), (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn unlink_wallet(
    Path(wallet): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = wallet_id(&wallet)?;
    found(state.wallets()?.store.unlink(owner, id).await)
}

/// How far reading a wallet got.
#[derive(Debug, Serialize, ToSchema)]
pub struct WalletSync {
    /// False while the first read goes on: call again.
    pub complete: bool,
    /// How much of the first read is done, in percent.
    #[schema(minimum = 0, maximum = 100)]
    pub progress_pct: u32,
    /// When the venue was last read.
    pub as_of_ms: Timestamp,
    /// Closed trades, fees and funding are known from here on.
    pub from_ms: Timestamp,
    /// The venue knows nothing of the address: there is no history to read.
    pub empty: bool,
}

impl From<&Ledger> for WalletSync {
    fn from(ledger: &Ledger) -> Self {
        Self {
            complete: ledger.complete && ledger.caught_up(),
            progress_pct: (ledger.progress() * 100.0) as u32,
            as_of_ms: ledger.holdings.at,
            from_ms: ledger.fills.from,
            empty: ledger.untouched(),
        }
    }
}

fn venue_refusal(error: VenueError, now: Timestamp) -> ApiError {
    match error {
        VenueError::Unavailable => ApiError::VenueUnavailable,
        VenueError::Busy { until } => Limit::from(Action::SyncWallets).refusal(now.until(until)),
    }
}

/// Reads one step of a wallet's records from the venue. The first read takes several; after it, one
/// step brings the wallet up to date. A wallet read seconds ago is answered as it is.
#[utoipa::path(post, path = "/v1/wallets/{wallet}/sync", tag = "wallets", security(("session" = [])),
    params(("wallet" = WalletId, Path)),
    responses((status = 200, body = WalletSync), (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse),
        (status = 503, description = "Wallets or the venue are unavailable; what was read stays", body = ErrorResponse)))]
pub async fn sync_wallet(
    Path(wallet): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<WalletSync>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let id = wallet_id(&wallet)?;
    state.spend(Action::SyncWallets, owner, 1)?;
    let services = state.wallets()?;
    let venue = services.venue.as_ref().ok_or(ApiError::VenueUnavailable)?;
    let now = state.services()?.clock.now();
    let stored = services
        .store
        .ledger(owner, id)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownWallet)?;
    if let Some(ledger) = &stored.ledger
        && !sync::due(Some(ledger), now)
    {
        return Ok(Json(ledger.into()));
    }
    services
        .store
        .take_step(owner, Window::new(Exact::SyncWallet, now))
        .await
        .map_err(unavailable)?
        .admitted(now)?;
    let ledger = sync::step(&**venue, stored.ledger, &stored.wallet.address, now)
        .await
        .map_err(|error| venue_refusal(error, now))?;
    let saved = services
        .store
        .save_ledger(owner, id, stored.revision, &ledger)
        .await
        .map_err(unavailable)?;
    if saved {
        return Ok(Json((&ledger).into()));
    }
    // Another tab's step was stored first, or the wallet was disconnected meanwhile.
    let current = services.store.ledger(owner, id).await;
    match current
        .map_err(unavailable)?
        .ok_or(ApiError::UnknownWallet)?
        .ledger
    {
        Some(current) => Ok(Json((&current).into())),
        None => Err(ApiError::WalletsUnavailable),
    }
}

fn found(changed: StoreResult<bool>) -> Result<StatusCode, ApiError> {
    if changed.map_err(unavailable)? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::UnknownWallet)
    }
}

/// Forgets messages a day old, which no limit counts any more. Run by the daily cron.
pub async fn delete_stale(store: &dyn WalletStore, now: Timestamp) -> StoreResult<()> {
    store.delete_stale(now - DAY).await
}
