use std::{collections::BTreeMap, time::Duration};

use axum::{
    Json,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{clock::whole_seconds, store::StoreError};

/// Stable error shape for every non-2xx API response.
#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorResponse {
    error: ErrorBody,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ErrorBody {
    code: ErrorCode,
    /// Safe to show to people.
    message: &'static str,
    /// Present when the caller should wait before retrying.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(minimum = 1)]
    retry_after_seconds: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum ErrorCode {
    InvalidRequest,
    InvalidEmail,
    InvalidCode,
    TooManyAttempts,
    RateLimited,
    EmailUnavailable,
    Unauthenticated,
    UnknownInstrument,
    Unavailable,
}

/// An error response as the web application reproduces it: its status and body.
#[derive(Debug, Serialize)]
pub(crate) struct SharedError {
    status: u16,
    error: ErrorBody,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiError {
    InvalidRequest,
    InvalidEmail,
    InvalidCode,
    TooManyAttempts,
    RateLimited { retry_after: Duration },
    EmailUnavailable,
    Unauthenticated,
    AuthUnavailable,
    UnknownInstrument,
    MarketDataUnavailable,
    AssistantUnavailable,
}

impl ApiError {
    fn parts(self) -> (StatusCode, ErrorCode, &'static str, Option<u32>) {
        match self {
            Self::InvalidRequest => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRequest,
                "The request is not valid.",
                None,
            ),
            Self::InvalidEmail => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidEmail,
                "Enter a full address, like name@example.com.",
                None,
            ),
            Self::InvalidCode => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::InvalidCode,
                "That code didn't match or has expired. Check the latest email and try again.",
                None,
            ),
            Self::TooManyAttempts => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::TooManyAttempts,
                "Too many attempts for this code. Request a new one.",
                None,
            ),
            Self::RateLimited { retry_after } => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                "Too many codes requested. Wait a moment and try again.",
                Some(whole_seconds(retry_after).max(1)),
            ),
            Self::EmailUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::EmailUnavailable,
                "We couldn't send the email. Try again in a moment.",
                None,
            ),
            Self::Unauthenticated => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::Unauthenticated,
                "Sign in to continue.",
                None,
            ),
            Self::AuthUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Sign in is unavailable right now. Try again later.",
                None,
            ),
            Self::UnknownInstrument => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownInstrument,
                "That market is not available.",
                None,
            ),
            Self::MarketDataUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Market data is unavailable right now. Try again later.",
                None,
            ),
            Self::AssistantUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Era is unavailable right now. Try again later.",
                None,
            ),
        }
    }

    /// Errors the web application answers with itself, before calling the API or when it
    /// cannot reach it, keyed by name. Exported with the contract, so both say the same.
    pub(crate) fn shared() -> BTreeMap<&'static str, SharedError> {
        [
            ("invalid_request", Self::InvalidRequest),
            ("unauthenticated", Self::Unauthenticated),
            ("auth_unavailable", Self::AuthUnavailable),
            ("market_data_unavailable", Self::MarketDataUnavailable),
            ("assistant_unavailable", Self::AssistantUnavailable),
        ]
        .into_iter()
        .map(|(name, error)| {
            let status = error.parts().0.as_u16();
            (
                name,
                SharedError {
                    status,
                    error: error.body(),
                },
            )
        })
        .collect()
    }

    /// The error as it appears inside a stream event, after the response has started.
    pub(crate) fn body(self) -> ErrorBody {
        let (_, code, message, retry_after_seconds) = self.parts();
        ErrorBody {
            code,
            message,
            retry_after_seconds,
        }
    }
}

/// Storage failures are logged by the adapter and reported as a generic outage.
impl From<StoreError> for ApiError {
    fn from(_: StoreError) -> Self {
        Self::AuthUnavailable
    }
}

/// The platform random source failed; nothing secret was produced.
impl From<getrandom::Error> for ApiError {
    fn from(_: getrandom::Error) -> Self {
        Self::AuthUnavailable
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code, message, retry_after_seconds) = self.parts();
        let mut response = (
            status,
            Json(ErrorResponse {
                error: ErrorBody {
                    code,
                    message,
                    retry_after_seconds,
                },
            }),
        )
            .into_response();
        if let Some(seconds) = retry_after_seconds {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}
