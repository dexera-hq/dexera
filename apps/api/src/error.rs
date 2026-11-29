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
    InvalidUsername,
    InvalidPassword,
    UsernameTaken,
    AccountExists,
    NoAccount,
    InvalidCredentials,
    WrongCurrentPassword,
    PasswordUnchanged,
    PasswordChanged,
    TooManyAttempts,
    RateLimited,
    EmailUnavailable,
    Unauthenticated,
    UnknownInstrument,
    InvalidRoomName,
    InvalidRoomPassword,
    RoomNameTaken,
    RoomLimitReached,
    UnknownRoom,
    RoomNotOwned,
    UnknownMessage,
    MessageNotOwned,
    RoomJoinRefused,
    InvalidAvatar,
    UnknownAvatar,
    InvalidAlertLevel,
    InvalidAlertExpiry,
    InvalidAlertMessage,
    AlertLimitReached,
    UnknownAlert,
    AlertExpired,
    UnknownNotification,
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
    InvalidUsername,
    InvalidPassword,
    UsernameTaken,
    AccountExists,
    NoAccount,
    InvalidCredentials,
    TooManyAttempts,
    RateLimited { retry_after: Duration },
    SignInRateLimited { retry_after: Duration },
    UsernameChangeLimited { retry_after: Duration },
    PasswordChangeLimited { retry_after: Duration },
    WrongCurrentPassword,
    PasswordCodeRefused,
    PasswordUnchanged,
    PasswordChanged,
    AccountUnavailable,
    EmailUnavailable,
    Unauthenticated,
    AuthUnavailable,
    UnknownInstrument,
    MarketDataUnavailable,
    PortfolioUnavailable,
    AssistantUnavailable,
    InvalidRoomName,
    InvalidRoomPassword,
    RoomNameTaken,
    RoomLimitReached,
    UnknownRoom,
    RoomNotOwned,
    UnknownMessage,
    MessageNotOwned,
    RoomJoinRefused,
    InvalidAvatar,
    UnknownAvatar,
    PicturesUnavailable,
    ChatRateLimited { retry_after: Duration },
    ChatUnavailable,
    InvalidAlertLevel,
    InvalidAlertExpiry,
    InvalidAlertMessage,
    AlertLimitReached,
    UnknownAlert,
    AlertExpired,
    UnknownNotification,
    AlertsUnavailable,
    NotificationsUnavailable,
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
            Self::InvalidUsername => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidUsername,
                "Usernames are 3 to 20 letters, numbers or underscores.",
                None,
            ),
            Self::InvalidPassword => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidPassword,
                "Passwords are 8 to 128 characters, without line breaks.",
                None,
            ),
            Self::UsernameTaken => (
                StatusCode::CONFLICT,
                ErrorCode::UsernameTaken,
                "That username is taken. Choose another.",
                None,
            ),
            Self::AccountExists => (
                StatusCode::CONFLICT,
                ErrorCode::AccountExists,
                "This email already has an account. Sign in instead.",
                None,
            ),
            Self::NoAccount => (
                StatusCode::NOT_FOUND,
                ErrorCode::NoAccount,
                "No account uses this email yet. Sign up to create one.",
                None,
            ),
            Self::InvalidCredentials => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::InvalidCredentials,
                "That username, email or password is wrong.",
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
            Self::SignInRateLimited { retry_after } => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                "Too many sign-in attempts. Wait a few minutes, or sign in with an email code.",
                Some(whole_seconds(retry_after).max(1)),
            ),
            Self::UsernameChangeLimited { retry_after } => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                "You've changed your username too often. Try again in an hour.",
                Some(whole_seconds(retry_after).max(1)),
            ),
            Self::PasswordChangeLimited { retry_after } => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                "Too many attempts to change the password. Try again in 15 minutes.",
                Some(whole_seconds(retry_after).max(1)),
            ),
            Self::WrongCurrentPassword => (
                StatusCode::FORBIDDEN,
                ErrorCode::WrongCurrentPassword,
                "That isn't your current password. Try again, or use an email code.",
                None,
            ),
            // Refuses the change, not the session, so it is not a 401 as at sign in.
            Self::PasswordCodeRefused => (
                StatusCode::FORBIDDEN,
                ErrorCode::InvalidCode,
                "That code didn't match or has expired. Check the latest email and try again.",
                None,
            ),
            Self::PasswordUnchanged => (
                StatusCode::BAD_REQUEST,
                ErrorCode::PasswordUnchanged,
                "That's already your password. Choose a different one.",
                None,
            ),
            Self::PasswordChanged => (
                StatusCode::CONFLICT,
                ErrorCode::PasswordChanged,
                "Your password or code was used by another request. Start again.",
                None,
            ),
            Self::AccountUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Account settings are unavailable right now. Try again later.",
                None,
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
            Self::PortfolioUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Portfolio is unavailable right now. Try again later.",
                None,
            ),
            Self::AssistantUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Era is unavailable right now. Try again later.",
                None,
            ),
            Self::InvalidRoomName => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRoomName,
                "Room names are 3 to 40 letters, numbers or spaces, and may use . _ - '.",
                None,
            ),
            Self::InvalidRoomPassword => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRoomPassword,
                "Passwords are 6 to 64 characters, without line breaks.",
                None,
            ),
            Self::RoomNameTaken => (
                StatusCode::CONFLICT,
                ErrorCode::RoomNameTaken,
                "That room name is taken. Choose another.",
                None,
            ),
            Self::RoomLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::RoomLimitReached,
                "You've created the most rooms allowed.",
                None,
            ),
            Self::UnknownRoom => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownRoom,
                "That room doesn't exist, or you haven't joined it.",
                None,
            ),
            Self::RoomNotOwned => (
                StatusCode::FORBIDDEN,
                ErrorCode::RoomNotOwned,
                "Only the person who created a room can delete it.",
                None,
            ),
            Self::UnknownMessage => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownMessage,
                "That message doesn't exist or was deleted.",
                None,
            ),
            Self::MessageNotOwned => (
                StatusCode::FORBIDDEN,
                ErrorCode::MessageNotOwned,
                "Only the person who wrote a message can change it.",
                None,
            ),
            Self::RoomJoinRefused => (
                StatusCode::FORBIDDEN,
                ErrorCode::RoomJoinRefused,
                "No room matches that name and password.",
                None,
            ),
            Self::InvalidAvatar => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAvatar,
                "Pictures must be PNG, JPEG or WebP images up to 64 KB.",
                None,
            ),
            Self::UnknownAvatar => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownAvatar,
                "That picture is no longer available.",
                None,
            ),
            Self::PicturesUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Pictures are unavailable right now. Try again later.",
                None,
            ),
            Self::ChatRateLimited { retry_after } => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                "You're going too fast. Wait a moment and try again.",
                Some(whole_seconds(retry_after).max(1)),
            ),
            Self::ChatUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Chat is unavailable right now. Try again later.",
                None,
            ),
            Self::InvalidAlertLevel => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertLevel,
                "Enter a level above zero, or a 24h change from -100% to 10,000%.",
                None,
            ),
            Self::InvalidAlertExpiry => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertExpiry,
                "Choose an expiration within the next 365 days.",
                None,
            ),
            Self::InvalidAlertMessage => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertMessage,
                "Messages are one line of up to 200 characters.",
                None,
            ),
            Self::AlertLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::AlertLimitReached,
                "You have the most alerts allowed. Delete one to add another.",
                None,
            ),
            Self::UnknownAlert => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownAlert,
                "That alert doesn't exist or was deleted.",
                None,
            ),
            Self::AlertExpired => (
                StatusCode::CONFLICT,
                ErrorCode::AlertExpired,
                "This alert's expiration has passed. Edit it to choose a new one.",
                None,
            ),
            Self::UnknownNotification => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownNotification,
                "That notification doesn't exist or was cleared.",
                None,
            ),
            Self::AlertsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Alerts are unavailable right now. Try again later.",
                None,
            ),
            Self::NotificationsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Notifications are unavailable right now. Try again later.",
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
            ("account_unavailable", Self::AccountUnavailable),
            ("market_data_unavailable", Self::MarketDataUnavailable),
            ("portfolio_unavailable", Self::PortfolioUnavailable),
            ("assistant_unavailable", Self::AssistantUnavailable),
            ("chat_unavailable", Self::ChatUnavailable),
            ("unknown_room", Self::UnknownRoom),
            ("unknown_message", Self::UnknownMessage),
            ("unknown_avatar", Self::UnknownAvatar),
            ("pictures_unavailable", Self::PicturesUnavailable),
            ("alerts_unavailable", Self::AlertsUnavailable),
            ("unknown_alert", Self::UnknownAlert),
            ("unknown_notification", Self::UnknownNotification),
            ("notifications_unavailable", Self::NotificationsUnavailable),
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
