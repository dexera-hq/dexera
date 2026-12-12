//! The landing page's waitlist: addresses of people who asked to hear when Dexera opens.
//!
//! Joining needs no session, so it is limited per network, by the statement that stores the
//! address. An address is listed once, and joining again answers as the first time did, so nothing
//! here says who is on the list. No route reads it.

use std::{collections::HashMap, sync::Mutex};

use async_trait::async_trait;
use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::{
    AppState,
    auth::{
        self,
        credentials::{ClientDigest, EmailAddress},
    },
    clock::Timestamp,
    error::{ApiError, ErrorResponse},
    limits::{Admission, Exact, Window},
    store::{StoreError, StoreResult},
};

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct WaitlistRequest {
    // Parsed by the handler so a malformed address gets its own error code.
    #[schema(value_type = EmailAddress)]
    email: String,
}

/// An address about to be listed, and the network that asked.
#[derive(Debug, Clone)]
pub struct NewEntry {
    pub email: EmailAddress,
    pub client: Option<ClientDigest>,
    pub created_at: Timestamp,
}

#[async_trait]
pub trait WaitlistStore: Send + Sync {
    /// Lists the address unless it is listed already, which is admitted too and stores nothing.
    /// Refused while the network's `window` is full, whether or not the address is listed, so a
    /// refusal says nothing about the list either. A request without a network is not counted.
    async fn join(&self, entry: &NewEntry, window: Window) -> StoreResult<Admission>;
}

#[derive(Default)]
struct MemoryState {
    entries: HashMap<EmailAddress, NewEntry>,
    unavailable: bool,
}

#[derive(Default)]
pub struct MemoryWaitlistStore(Mutex<MemoryState>);

impl MemoryWaitlistStore {
    /// Every listed address, in no order.
    pub fn emails(&self) -> Vec<EmailAddress> {
        let state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        state.entries.keys().cloned().collect()
    }

    pub fn set_unavailable(&self, unavailable: bool) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).unavailable = unavailable;
    }
}

#[async_trait]
impl WaitlistStore for MemoryWaitlistStore {
    async fn join(&self, entry: &NewEntry, window: Window) -> StoreResult<Admission> {
        let mut state = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if state.unavailable {
            return Err(StoreError);
        }
        if let Some(client) = &entry.client {
            let theirs = state
                .entries
                .values()
                .filter(|listed| listed.client.as_ref() == Some(client))
                .map(|listed| listed.created_at);
            if let Some(full) = window.of(theirs) {
                return Ok(Admission::Refused(full));
            }
        }
        state
            .entries
            .entry(entry.email.clone())
            .or_insert_with(|| entry.clone());
        Ok(Admission::Admitted(()))
    }
}

fn unavailable(_: StoreError) -> ApiError {
    ApiError::WaitlistUnavailable
}

/// Adds an address to the waitlist. An address that is already listed gets the same answer.
#[utoipa::path(
    post,
    path = "/v1/waitlist",
    tag = "waitlist",
    request_body = WaitlistRequest,
    params(("x-dexera-client" = Option<String>, Header, description = "Visitor IP address set by the web application")),
    responses(
        (status = 204, description = "The address is on the waitlist"),
        (status = 400, description = "Malformed request or email address", body = ErrorResponse),
        (status = 429, description = "Too many sign-ups from this network", body = ErrorResponse),
        (status = 503, description = "Storage is unavailable", body = ErrorResponse)
    )
)]
pub async fn join_waitlist(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<WaitlistRequest>, JsonRejection>,
) -> Result<StatusCode, ApiError> {
    let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
    let email = EmailAddress::parse(&body.email).ok_or(ApiError::InvalidEmail)?;
    // The clock, and the secret that keys the network's digest.
    let services = state
        .services()
        .map_err(|_| ApiError::WaitlistUnavailable)?;
    let now = services.clock.now();
    let entry = NewEntry {
        email,
        client: auth::client_digest(services, &headers),
        created_at: now,
    };
    state
        .waitlist()?
        .join(&entry, Window::new(Exact::JoinWaitlist, now))
        .await
        .map_err(unavailable)?
        .admitted(now)?;
    tracing::info!("waitlist_joined");
    Ok(StatusCode::NO_CONTENT)
}
