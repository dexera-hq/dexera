//! Opt-in public profiles. Only the username and avatar cross the public boundary.
use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState,
    auth::{authenticate, credentials::Username, session_digest},
    error::{ApiError, ErrorResponse},
    store::AvatarId,
};

#[derive(Deserialize, Serialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct ProfileVisibility {
    pub public: bool,
}

#[derive(Serialize, ToSchema)]
pub struct PublicProfile {
    pub username: Username,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<AvatarId>,
}

fn uncached(result: Result<impl Serialize, ApiError>) -> Response {
    let mut response = match result {
        Ok(value) => Json(value).into_response(),
        Err(error) => error.into_response(),
    };
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}

#[utoipa::path(
    get, path = "/v1/account/profile-visibility", tag = "account", security(("session" = [])),
    responses((status = 200, description = "Owner's profile visibility", body = ProfileVisibility),
        (status = 401, description = "Sign in required", body = ErrorResponse),
        (status = 503, description = "Storage unavailable", body = ErrorResponse))
)]
pub async fn profile_visibility(State(state): State<AppState>, headers: HeaderMap) -> Response {
    uncached(
        async {
            let session = authenticate(&state, &headers).await?;
            let public = state
                .services()?
                .store
                .profile_visibility(session.account.id)
                .await?;
            Ok(ProfileVisibility { public })
        }
        .await,
    )
}

#[utoipa::path(
    put, path = "/v1/account/profile-visibility", tag = "account", security(("session" = [])), request_body = ProfileVisibility,
    responses((status = 200, description = "Visibility saved", body = ProfileVisibility),
        (status = 400, description = "Invalid request or username required", body = ErrorResponse),
        (status = 401, description = "Sign in required", body = ErrorResponse),
        (status = 503, description = "Storage unavailable", body = ErrorResponse))
)]
pub async fn update_profile_visibility(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<ProfileVisibility>, JsonRejection>,
) -> Response {
    uncached(
        async {
            let session = authenticate(&state, &headers).await?;
            let Json(body) = body.map_err(|_| ApiError::InvalidRequest)?;
            if body.public && session.account.username.is_none() {
                return Err(ApiError::InvalidUsername);
            }
            let services = state.services()?;
            let token = session_digest(&headers).ok_or(ApiError::Unauthenticated)?;
            if !services
                .store
                .update_profile_visibility(
                    session.account.id,
                    &token,
                    body.public,
                    services.clock.now(),
                )
                .await?
            {
                return Err(ApiError::Unauthenticated);
            }
            tracing::info!("profile_visibility_updated");
            Ok(body)
        }
        .await,
    )
}

#[utoipa::path(
    get, path = "/v1/profiles/{username}", tag = "account",
    params(("username" = String, Path, description = "Public username")),
    responses((status = 200, description = "Minimal public profile", body = PublicProfile),
        (status = 404, description = "Private or unknown profile", body = ErrorResponse),
        (status = 503, description = "Storage unavailable", body = ErrorResponse))
)]
pub async fn public_profile(
    State(state): State<AppState>,
    Path(username): Path<String>,
) -> Response {
    uncached(
        async {
            let services = state.services()?;
            let username = Username::parse(&username).ok_or(ApiError::UnknownProfile)?;
            let profile = services
                .store
                .public_profile(&username)
                .await?
                .ok_or(ApiError::UnknownProfile)?;
            Ok(PublicProfile {
                username: profile.username,
                avatar: profile.avatar,
            })
        }
        .await,
    )
}
