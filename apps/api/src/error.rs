use std::{collections::BTreeMap, time::Duration};

use axum::{
    Json,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    clock::whole_seconds,
    limits::{self, Exact, Limit},
    store::StoreError,
};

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
    ReplayChanged,
    UnknownReplayTrade,
    WatchlistConflict,
    UnknownWatchlist,
    InvalidRequest,
    InvalidEmail,
    InvalidCode,
    InvalidUsername,
    InvalidPassword,
    UsernameTaken,
    AccountExists,
    NoAccount,
    InvalidCredentials,
    PasswordsOff,
    WrongCurrentPassword,
    EmailCodeRequired,
    PasswordUnchanged,
    PasswordChanged,
    TooManyAttempts,
    RateLimited,
    RepeatedMessage,
    EmailUnavailable,
    Unauthenticated,
    UnknownInstrument,
    UnknownLogo,
    InvalidRoomName,
    InvalidRoomPassword,
    RoomNameTaken,
    RoomLimitReached,
    UnknownRoom,
    RoomNotOwned,
    UnknownMessage,
    MessageNotOwned,
    RoomJoinRefused,
    UnknownPerson,
    UnknownPage,
    UnknownReport,
    BlockLimitReached,
    NotAllowed,
    AlreadySo,
    LastAdmin,
    OwnerCannotLeave,
    TimedOut,
    ChatSuspended,
    TheirRoomLimit,
    InvalidAvatar,
    UnknownAvatar,
    InvalidAlertLevel,
    UnsupportedAlertMetric,
    InvalidAlertExpiry,
    InvalidAlertMessage,
    AlertLimitReached,
    UnknownAlert,
    AlertExpired,
    UnknownNotification,
    InvalidSignature,
    WalletMismatch,
    ContractWallet,
    WalletChallengeExpired,
    WalletLimitReached,
    UnknownWallet,
    VenueUnavailable,
    UnknownArticle,
    UnknownMarket,
    UnknownEvent,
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
    ReplayChanged,
    UnknownReplayTrade,
    WatchlistConflict,
    UnknownWatchlist,
    WatchlistsUnavailable,
    InvalidRequest,
    InvalidEmail,
    InvalidCode,
    InvalidUsername,
    InvalidPassword,
    UsernameTaken,
    AccountExists,
    NoAccount,
    InvalidCredentials,
    PasswordsOff,
    WrongCurrentPassword,
    /// A code was needed: the account has no password to prove the change with.
    PasswordCodeRequired,
    /// A password change's code was wrong. It refuses the change, not the session, so it is not a
    /// 401 as at sign in.
    PasswordCodeRefused,
    PasswordUnchanged,
    PasswordChanged,
    TooManyAttempts,
    /// A limit of the table (`limits::Limit`), in its words, and when it has room again.
    RateLimited {
        limit: Limit,
        retry_after: Duration,
    },
    /// A stream ended for a newer one of the account's.
    StreamReplaced,
    AccountUnavailable,
    EmailUnavailable,
    Unauthenticated,
    AuthUnavailable,
    UnknownInstrument,
    UnknownLogo,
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
    UnknownPerson,
    UnknownPage,
    UnknownReport,
    BlockLimitReached,
    NotAllowed,
    AlreadySo,
    LastAdmin,
    OwnerCannotLeave,
    TimedOut,
    ChatSuspended,
    TheirRoomLimit,
    InvalidAvatar,
    UnknownAvatar,
    PicturesUnavailable,
    ChatUnavailable,
    InvalidAlertLevel,
    UnsupportedAlertMetric,
    InvalidAlertExpiry,
    InvalidAlertMessage,
    AlertLimitReached,
    UnknownAlert,
    AlertExpired,
    UnknownNotification,
    AlertsUnavailable,
    NotificationsUnavailable,
    InvalidSignature,
    WalletMismatch,
    ContractWallet,
    WalletChallengeExpired,
    WalletLimitReached,
    UnknownWallet,
    WalletsUnavailable,
    VenueUnavailable,
    UnknownArticle,
    NewsUnavailable,
    UnknownMarket,
    UnknownEvent,
    ContextUnavailable,
}

impl ApiError {
    fn parts(self) -> (StatusCode, ErrorCode, &'static str) {
        match self {
            Self::WatchlistConflict => (
                StatusCode::CONFLICT,
                ErrorCode::WatchlistConflict,
                "Your watchlists changed elsewhere. Reload them before trying again.",
            ),
            Self::UnknownWatchlist => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownWatchlist,
                "That watchlist doesn't exist or was deleted.",
            ),
            Self::WatchlistsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Watchlists are unavailable right now. Try again later.",
            ),
            Self::InvalidRequest => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRequest,
                "The request is not valid.",
            ),
            Self::InvalidEmail => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidEmail,
                "Enter a full address, like name@example.com.",
            ),
            Self::InvalidCode => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::InvalidCode,
                "That code didn't match or has expired. Check the latest email and try again.",
            ),
            Self::InvalidUsername => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidUsername,
                "Usernames are 3 to 20 letters, numbers or underscores.",
            ),
            Self::InvalidPassword => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidPassword,
                "Passwords are 8 to 128 characters, without line breaks.",
            ),
            Self::UsernameTaken => (
                StatusCode::CONFLICT,
                ErrorCode::UsernameTaken,
                "That username is taken. Choose another.",
            ),
            Self::AccountExists => (
                StatusCode::CONFLICT,
                ErrorCode::AccountExists,
                "This email already has an account. Sign in instead.",
            ),
            Self::NoAccount => (
                StatusCode::NOT_FOUND,
                ErrorCode::NoAccount,
                "No account uses this email yet. Sign up to create one.",
            ),
            Self::InvalidCredentials => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::InvalidCredentials,
                "That username, email or password is wrong.",
            ),
            Self::PasswordsOff => (
                StatusCode::FORBIDDEN,
                ErrorCode::PasswordsOff,
                "Passwords are off for now. Reload the page and use an email code.",
            ),
            Self::WrongCurrentPassword => (
                StatusCode::FORBIDDEN,
                ErrorCode::WrongCurrentPassword,
                "That isn't your current password. Try again, or use an email code.",
            ),
            Self::PasswordCodeRequired => (
                StatusCode::FORBIDDEN,
                ErrorCode::EmailCodeRequired,
                "Confirm it's you with a code sent to your email.",
            ),
            Self::PasswordCodeRefused => (
                StatusCode::FORBIDDEN,
                ErrorCode::InvalidCode,
                "That code didn't match or has expired. Check the latest email and try again.",
            ),
            Self::PasswordUnchanged => (
                StatusCode::BAD_REQUEST,
                ErrorCode::PasswordUnchanged,
                "That's already your password. Choose a different one.",
            ),
            Self::PasswordChanged => (
                StatusCode::CONFLICT,
                ErrorCode::PasswordChanged,
                "Your password or code was used by another request. Start again.",
            ),
            Self::TooManyAttempts => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::TooManyAttempts,
                "Too many attempts for this code. Request a new one.",
            ),
            Self::RateLimited { limit, .. } => (
                StatusCode::TOO_MANY_REQUESTS,
                // Told apart because sending it again later would not help.
                if limit == Limit::Exact(Exact::RepeatMessage) {
                    ErrorCode::RepeatedMessage
                } else {
                    ErrorCode::RateLimited
                },
                limit.rule().message,
            ),
            Self::StreamReplaced => (
                StatusCode::TOO_MANY_REQUESTS,
                ErrorCode::RateLimited,
                limits::STREAMS_MESSAGE,
            ),
            Self::AccountUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Account settings are unavailable right now. Try again later.",
            ),
            Self::EmailUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::EmailUnavailable,
                "We couldn't send the email. Try again in a moment.",
            ),
            Self::Unauthenticated => (
                StatusCode::UNAUTHORIZED,
                ErrorCode::Unauthenticated,
                "Sign in to continue.",
            ),
            Self::AuthUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Sign in is unavailable right now. Try again later.",
            ),
            Self::ReplayChanged => (
                StatusCode::CONFLICT,
                ErrorCode::ReplayChanged,
                "Historical data changed. Restart the replay.",
            ),
            Self::UnknownReplayTrade => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownReplayTrade,
                "This closed trade is unavailable.",
            ),
            Self::UnknownInstrument => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownInstrument,
                "That market is not available.",
            ),
            Self::UnknownLogo => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownLogo,
                "That market has no logo.",
            ),
            Self::MarketDataUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Market data is unavailable right now. Try again later.",
            ),
            Self::PortfolioUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Portfolio is unavailable right now. Try again later.",
            ),
            Self::AssistantUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Era is unavailable right now. Try again later.",
            ),
            Self::InvalidRoomName => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRoomName,
                "Room names are 3 to 40 letters, numbers or spaces, and may use . _ - '.",
            ),
            Self::InvalidRoomPassword => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidRoomPassword,
                "Passwords are 6 to 64 characters, without line breaks.",
            ),
            Self::RoomNameTaken => (
                StatusCode::CONFLICT,
                ErrorCode::RoomNameTaken,
                "That room name is taken. Choose another.",
            ),
            Self::RoomLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::RoomLimitReached,
                "You've created the most rooms allowed.",
            ),
            Self::UnknownRoom => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownRoom,
                "That room doesn't exist, or you haven't joined it.",
            ),
            Self::RoomNotOwned => (
                StatusCode::FORBIDDEN,
                ErrorCode::RoomNotOwned,
                "Only the person who created a room can delete it.",
            ),
            Self::UnknownMessage => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownMessage,
                "That message doesn't exist or was deleted.",
            ),
            Self::MessageNotOwned => (
                StatusCode::FORBIDDEN,
                ErrorCode::MessageNotOwned,
                "Only the person who wrote a message can change it.",
            ),
            Self::RoomJoinRefused => (
                StatusCode::FORBIDDEN,
                ErrorCode::RoomJoinRefused,
                "No room matches that name and password.",
            ),
            Self::UnknownPerson => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownPerson,
                "That person isn't here.",
            ),
            Self::UnknownPage => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownPage,
                "There is nothing here.",
            ),
            Self::UnknownReport => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownReport,
                "That report isn't here any more.",
            ),
            Self::BlockLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::BlockLimitReached,
                "You've blocked as many people as you can. Unblock someone first.",
            ),
            Self::NotAllowed => (
                StatusCode::FORBIDDEN,
                ErrorCode::NotAllowed,
                "You can't do that here.",
            ),
            Self::AlreadySo => (
                StatusCode::CONFLICT,
                ErrorCode::AlreadySo,
                "That's already the case. Reload to see how things are.",
            ),
            Self::LastAdmin => (
                StatusCode::CONFLICT,
                ErrorCode::LastAdmin,
                "Dexera needs an admin. Make someone else one first.",
            ),
            Self::OwnerCannotLeave => (
                StatusCode::CONFLICT,
                ErrorCode::OwnerCannotLeave,
                "You own this room. Give it to someone or delete it first.",
            ),
            Self::TimedOut => (
                StatusCode::FORBIDDEN,
                ErrorCode::TimedOut,
                "You're timed out in this room.",
            ),
            Self::ChatSuspended => (
                StatusCode::FORBIDDEN,
                ErrorCode::ChatSuspended,
                "Your account can't take part in chat right now.",
            ),
            Self::TheirRoomLimit => (
                StatusCode::CONFLICT,
                ErrorCode::TheirRoomLimit,
                "They own the most rooms allowed.",
            ),
            Self::InvalidAvatar => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAvatar,
                "Pictures must be PNG, JPEG or WebP images up to 64 KB.",
            ),
            Self::UnknownAvatar => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownAvatar,
                "That picture is no longer available.",
            ),
            Self::PicturesUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Pictures are unavailable right now. Try again later.",
            ),
            Self::ChatUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Chat is unavailable right now. Try again later.",
            ),
            Self::InvalidAlertLevel => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertLevel,
                "Enter a level above zero, a 24h change from -100% to 10,000%, or a funding rate from -10% to 10%.",
            ),
            Self::UnsupportedAlertMetric => (
                StatusCode::BAD_REQUEST,
                ErrorCode::UnsupportedAlertMetric,
                "Funding rate and open interest alerts are available on perpetual markets only.",
            ),
            Self::InvalidAlertExpiry => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertExpiry,
                "Choose an expiration within the next 365 days.",
            ),
            Self::InvalidAlertMessage => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidAlertMessage,
                "Messages are one line of up to 200 characters.",
            ),
            Self::AlertLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::AlertLimitReached,
                "You have the most alerts allowed. Delete one to add another.",
            ),
            Self::UnknownAlert => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownAlert,
                "That alert doesn't exist or was deleted.",
            ),
            Self::AlertExpired => (
                StatusCode::CONFLICT,
                ErrorCode::AlertExpired,
                "This alert's expiration has passed. Edit it to choose a new one.",
            ),
            Self::UnknownNotification => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownNotification,
                "That notification doesn't exist or was cleared.",
            ),
            Self::AlertsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Alerts are unavailable right now. Try again later.",
            ),
            Self::NotificationsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Notifications are unavailable right now. Try again later.",
            ),
            Self::InvalidSignature => (
                StatusCode::BAD_REQUEST,
                ErrorCode::InvalidSignature,
                "Your wallet's signature isn't valid. Try connecting again.",
            ),
            Self::WalletMismatch => (
                StatusCode::FORBIDDEN,
                ErrorCode::WalletMismatch,
                "Another account in your wallet signed. Switch to the one you chose, or connect again.",
            ),
            Self::ContractWallet => (
                StatusCode::UNPROCESSABLE_ENTITY,
                ErrorCode::ContractWallet,
                "Smart contract wallets aren't supported yet. Connect a regular wallet account.",
            ),
            Self::WalletChallengeExpired => (
                StatusCode::GONE,
                ErrorCode::WalletChallengeExpired,
                "That request expired or was already used. Connect again.",
            ),
            Self::WalletLimitReached => (
                StatusCode::CONFLICT,
                ErrorCode::WalletLimitReached,
                "You've connected the most wallets allowed. Disconnect one to add another.",
            ),
            Self::UnknownWallet => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownWallet,
                "That wallet is no longer connected.",
            ),
            Self::WalletsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "Wallets are unavailable right now. Try again later.",
            ),
            Self::VenueUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::VenueUnavailable,
                "Hyperliquid can't be read right now. What was read before stays.",
            ),
            Self::UnknownArticle => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownArticle,
                "That story isn't here any more.",
            ),
            Self::NewsUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "News is unavailable right now. Try again later.",
            ),
            Self::UnknownMarket => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownMarket,
                "There is nothing for that market yet.",
            ),
            Self::UnknownEvent => (
                StatusCode::NOT_FOUND,
                ErrorCode::UnknownEvent,
                "There is no history for that calendar event.",
            ),
            Self::ContextUnavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                ErrorCode::Unavailable,
                "This part of Intelligence is unavailable right now. Try again later.",
            ),
        }
    }

    /// How long the caller should wait before trying again, when that would help.
    fn retry_after_seconds(self) -> Option<u32> {
        let wait = match self {
            Self::RateLimited { retry_after, .. } => retry_after,
            Self::StreamReplaced => limits::STREAM_WAIT,
            _ => return None,
        };
        Some(whole_seconds(wait).max(1))
    }

    /// Errors the web application answers with itself, before calling the API or when it
    /// cannot reach it, keyed by name. Exported with the contract, so both say the same.
    pub(crate) fn shared() -> BTreeMap<&'static str, SharedError> {
        [
            ("invalid_request", Self::InvalidRequest),
            ("watchlists_unavailable", Self::WatchlistsUnavailable),
            ("unauthenticated", Self::Unauthenticated),
            ("auth_unavailable", Self::AuthUnavailable),
            ("unknown_logo", Self::UnknownLogo),
            ("account_unavailable", Self::AccountUnavailable),
            ("market_data_unavailable", Self::MarketDataUnavailable),
            ("portfolio_unavailable", Self::PortfolioUnavailable),
            ("assistant_unavailable", Self::AssistantUnavailable),
            ("chat_unavailable", Self::ChatUnavailable),
            ("unknown_room", Self::UnknownRoom),
            ("unknown_message", Self::UnknownMessage),
            ("unknown_person", Self::UnknownPerson),
            ("unknown_page", Self::UnknownPage),
            ("unknown_report", Self::UnknownReport),
            ("invalid_username", Self::InvalidUsername),
            ("unknown_avatar", Self::UnknownAvatar),
            ("unknown_event", Self::UnknownEvent),
            ("pictures_unavailable", Self::PicturesUnavailable),
            ("alerts_unavailable", Self::AlertsUnavailable),
            ("unknown_alert", Self::UnknownAlert),
            ("unknown_notification", Self::UnknownNotification),
            ("notifications_unavailable", Self::NotificationsUnavailable),
            ("wallets_unavailable", Self::WalletsUnavailable),
            ("unknown_wallet", Self::UnknownWallet),
            ("unknown_article", Self::UnknownArticle),
            ("news_unavailable", Self::NewsUnavailable),
            ("unknown_market", Self::UnknownMarket),
            ("context_unavailable", Self::ContextUnavailable),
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
        let (_, code, message) = self.parts();
        ErrorBody {
            code,
            message,
            retry_after_seconds: self.retry_after_seconds(),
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
        let (status, ..) = self.parts();
        let error = self.body();
        let retry_after_seconds = error.retry_after_seconds;
        let mut response = (status, Json(ErrorResponse { error })).into_response();
        if let Some(seconds) = retry_after_seconds {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}
