//! Profile pictures: a small image each account may show beside its chat messages.
//!
//! The bytes live in object storage (R2) under the picture's id, and the account row points at
//! the picture it shows. Every upload gets a new id, so a picture's address never changes what
//! it shows and browsers may keep it for good; replacing or removing a picture deletes the old
//! object, and a picture no account shows is never served. The browser crops and scales a
//! picture before uploading it.

pub mod image;
pub mod store;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    AppState, auth,
    error::{ApiError, ErrorResponse},
    limits::Action,
    schema::{self, named_schema},
    store::{AvatarId, StoreError},
};
use image::AvatarImage;

pub use image::{AVATAR_BODY_LIMIT_BYTES, AvatarType, MAX_AVATAR_BASE64, MAX_AVATAR_BYTES};

/// Pictures never change under an id, and only signed-in browsers may keep them.
pub const AVATAR_CACHE_CONTROL: &str = "private, max-age=31536000, immutable";
/// Even if a browser were tricked into opening a picture as a page, nothing in it could run.
pub const AVATAR_CONTENT_SECURITY_POLICY: &str = "default-src 'none'; sandbox";

named_schema!(
    AvatarId,
    schema::string()
        .pattern(Some(schema::UUID_PATTERN))
        .description(Some(
            "A profile picture. Its image is at GET /v1/avatars/{avatar} and never changes."
        ))
);

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct AvatarUpload {
    /// A PNG, JPEG or WebP image of at most 64 KiB, as standard base64.
    // Utoipa takes literal limits; a test holds this one to the constant.
    #[schema(min_length = 1, max_length = 87384)]
    image: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AccountAvatar {
    /// The picture the account now shows.
    avatar: AvatarId,
}

/// Storage failures are logged by the adapter and reported as a picture outage.
fn unavailable(_: StoreError) -> ApiError {
    ApiError::PicturesUnavailable
}

/// Sets the account's profile picture, replacing any previous one. The picture is a PNG, JPEG
/// or WebP image of at most 64 KiB, sent as base64; it gets a new id each time.
#[utoipa::path(
    put,
    path = "/v1/account/avatar",
    tag = "account",
    security(("session" = [])),
    request_body = AvatarUpload,
    responses(
        (status = 200, description = "The picture was saved", body = AccountAvatar),
        (status = 400, description = "Malformed request, or not a PNG, JPEG or WebP image within the size limit", body = ErrorResponse),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Pictures are unavailable", body = ErrorResponse)
    )
)]
pub async fn upload_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Result<Json<AvatarUpload>, JsonRejection>,
) -> Result<Json<AccountAvatar>, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SavePicture, account, 1)?;
    let Json(body) = body.map_err(|_| ApiError::InvalidAvatar)?;
    let image = AvatarImage::parse(&body.image).ok_or(ApiError::InvalidAvatar)?;
    let pictures = state.pictures()?;
    let store = &state.services()?.store;
    let id = AvatarId::new();
    // Stored before the account points at it, so the account never shows a missing picture.
    pictures.put(id, &image).await.map_err(unavailable)?;
    let previous = match store.set_avatar(account, Some(id)).await {
        Ok(previous) => previous,
        Err(error) => {
            if pictures.delete(id).await.is_err() {
                tracing::warn!("avatar_object_orphaned");
            }
            return Err(unavailable(error));
        }
    };
    if let Some(previous) = previous {
        discard(pictures.as_ref(), previous).await;
    }
    tracing::info!("avatar_saved");
    Ok(Json(AccountAvatar { avatar: id }))
}

/// Removes the account's profile picture; their messages show their initials again.
#[utoipa::path(
    delete,
    path = "/v1/account/avatar",
    tag = "account",
    security(("session" = [])),
    responses(
        (status = 204, description = "The account shows no picture"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Pictures are unavailable", body = ErrorResponse)
    )
)]
pub async fn delete_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let account = auth::authenticate(&state, &headers).await?.account.id;
    state.spend(Action::SavePicture, account, 1)?;
    let pictures = state.pictures()?;
    let previous = state
        .services()?
        .store
        .set_avatar(account, None)
        .await
        .map_err(unavailable)?;
    if let Some(previous) = previous {
        discard(pictures.as_ref(), previous).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// A profile picture's image. Its id changes with every upload, so it can be cached for good;
/// it is served as an image only (`nosniff` and a sandboxing policy). Requires a session.
#[utoipa::path(
    get,
    path = "/v1/avatars/{avatar}",
    tag = "account",
    security(("session" = [])),
    params(("avatar" = AvatarId, Path, description = "The picture")),
    responses(
        (status = 200, description = "The image: PNG, JPEG or WebP, as its Content-Type says", body = Vec<u8>, content_type = "image/*"),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 404, description = "No such picture, or it was replaced or removed", body = ErrorResponse),
        (status = 503, description = "Pictures are unavailable", body = ErrorResponse)
    )
)]
pub async fn get_avatar(
    Path(avatar): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let id = AvatarId::parse(&avatar).ok_or(ApiError::UnknownAvatar)?;
    let pictures = state.pictures()?;
    // A replaced picture whose object could not be deleted is still never served.
    if !state
        .services()?
        .store
        .avatar_in_use(id)
        .await
        .map_err(unavailable)?
    {
        return Err(ApiError::UnknownAvatar);
    }
    let Some(bytes) = pictures.get(id).await.map_err(unavailable)? else {
        tracing::error!("avatar_object_missing");
        return Err(ApiError::UnknownAvatar);
    };
    // The type is sniffed again rather than read from object metadata.
    let image = AvatarImage::from_bytes(bytes).ok_or_else(|| {
        tracing::error!("avatar_object_unreadable");
        ApiError::PicturesUnavailable
    })?;
    let mut response = image.bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(image.kind.as_str()),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(AVATAR_CACHE_CONTROL),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(AVATAR_CONTENT_SECURITY_POLICY),
    );
    Ok(response)
}

/// Deletes a picture no account shows any more. A failure leaves an object that is never
/// served, so it is logged rather than reported.
async fn discard(pictures: &dyn store::PictureStore, id: AvatarId) {
    if pictures.delete(id).await.is_err() {
        tracing::warn!("avatar_object_orphaned");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Utoipa needs literal limits, so the contract is checked against the constant here.
    #[test]
    fn the_contract_states_the_upload_limit() {
        let document = serde_json::to_value(crate::openapi()).unwrap();
        assert_eq!(
            document["components"]["schemas"]["AvatarUpload"]["properties"]["image"]["maxLength"],
            MAX_AVATAR_BASE64
        );
    }
}
