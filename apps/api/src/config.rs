//! Runtime configuration read from Worker variables and secrets, validated before any request
//! is served. Errors name the setting only; values are never logged.

use std::{error::Error, fmt};

use serde_json::{Value, json};
use strum::VariantArray;

use crate::{
    ai::allowance::{DEFAULT_CALLS_PER_DAY, MAX_CALLS_PER_DAY},
    intelligence::FeedId,
    market::history::HistoryMode,
    wallets::ownership::SiteOrigin,
};

/// Every setting the API reads. Variables live in `wrangler.jsonc`; secrets are synced by the
/// deploy script and, locally, written by the dev runner. The scripts read these names from
/// the exported `manifest`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, VariantArray)]
pub enum Setting {
    Environment,
    EmailDelivery,
    EmailFrom,
    AuthSecret,
    ResendApiKey,
    MarketData,
    MarketHistory,
    PortfolioData,
    Assistant,
    ChatSimulation,
    SiteOrigin,
    News,
    Positioning,
    Meetings,
    EconomicCalendar,
    AiModels,
    AiDailyCalls,
    OpenrouterApiKey,
}

impl Setting {
    /// Every setting: the variants, so a new one reaches the manifest without being listed.
    pub const ALL: &[Self] = Self::VARIANTS;

    pub const fn name(self) -> &'static str {
        match self {
            Self::Environment => "DEXERA_ENVIRONMENT",
            Self::EmailDelivery => "EMAIL_DELIVERY",
            Self::EmailFrom => "EMAIL_FROM",
            Self::AuthSecret => "AUTH_SECRET",
            Self::ResendApiKey => "RESEND_API_KEY",
            Self::MarketData => "MARKET_DATA",
            Self::MarketHistory => "MARKET_HISTORY",
            Self::PortfolioData => "PORTFOLIO_DATA",
            Self::Assistant => "ASSISTANT",
            Self::ChatSimulation => "CHAT_SIMULATION",
            Self::SiteOrigin => "SITE_ORIGIN",
            Self::News => "NEWS",
            Self::Positioning => "POSITIONING",
            Self::Meetings => "MEETINGS",
            Self::EconomicCalendar => "ECONOMIC_CALENDAR",
            Self::AiModels => "AI_MODELS",
            Self::AiDailyCalls => "AI_DAILY_CALLS",
            Self::OpenrouterApiKey => "OPENROUTER_API_KEY",
        }
    }

    /// Secrets are read from the Worker's secret store rather than plain variables.
    pub const fn is_secret(self) -> bool {
        matches!(
            self,
            Self::AuthSecret | Self::ResendApiKey | Self::OpenrouterApiKey
        )
    }

    /// Secrets the deploy workflow syncs and requires. The others are optional, set by hand with
    /// `wrangler secret put` when the feature that reads them is turned on.
    pub const fn is_synced(self) -> bool {
        self.is_secret() && !matches!(self, Self::OpenrouterApiKey)
    }
}

/// The D1 binding declared in `apps/api/wrangler.jsonc`.
pub const DATABASE_BINDING: &str = "DB";
/// The D1 binding for stored market data (`market::history`), a database of its own so the
/// account database stays small.
pub const MARKET_DATABASE_BINDING: &str = "MARKET_DB";
/// The R2 bucket binding for profile pictures, declared in `apps/api/wrangler.jsonc`.
pub const PICTURES_BINDING: &str = "PICTURES";

/// The only environment that may print sign-in codes instead of emailing them, or use mock
/// providers.
pub const LOCAL_ENVIRONMENT: &str = "local";

/// The variables local development runs with; the dev runner adds a random `AUTH_SECRET`.
/// Codes go to the log, market data comes from Hyperliquid, news from investingLive and
/// positioning from the CFTC's reports, the banks' meetings from their sites, the
/// assistant and the portfolio from the mock providers, and simulated people chat in simulated
/// rooms.
pub const LOCAL_SETTINGS: [(Setting, &str); 10] = [
    (Setting::Environment, LOCAL_ENVIRONMENT),
    (Setting::EmailDelivery, EmailDelivery::LOG),
    (Setting::MarketData, MarketProvider::HYPERLIQUID),
    (Setting::PortfolioData, Provider::MOCK),
    (Setting::Assistant, Provider::MOCK),
    (Setting::ChatSimulation, Provider::MOCK),
    (Setting::News, NewsProvider::INVESTINGLIVE),
    (Setting::Positioning, PositioningProvider::CFTC),
    (Setting::Meetings, MeetingsProvider::BANKS),
    (Setting::EconomicCalendar, EconomicCalendarProvider::BIQUOTE),
];

/// Resend API keys start with this.
const RESEND_KEY_PREFIX: &str = "re_";

/// What the dev runner and the deploy script need to know about configuration. Exported with
/// the contract (`contracts/settings.json`) so the scripts never restate it.
pub fn manifest() -> Value {
    let names = |wanted: fn(Setting) -> bool| -> Vec<&str> {
        Setting::ALL
            .iter()
            .copied()
            .filter(|setting| wanted(*setting))
            .map(Setting::name)
            .collect()
    };
    json!({
        "database_binding": DATABASE_BINDING,
        "market_database_binding": MARKET_DATABASE_BINDING,
        "pictures_binding": PICTURES_BINDING,
        "variables": names(|setting| !setting.is_secret()),
        "secrets": names(Setting::is_synced),
        "optional_secrets": names(|setting| setting.is_secret() && !setting.is_synced()),
        "local": LOCAL_SETTINGS
            .iter()
            .map(|(setting, value)| (setting.name().to_owned(), json!(value)))
            .collect::<serde_json::Map<_, _>>(),
        "auth_secret_min_bytes": AuthSecret::MIN_BYTES,
        "resend_api_key_prefix": RESEND_KEY_PREFIX,
        "crons": crate::budget::CRONS
            .iter()
            .map(|(name, cron)| ((*name).to_owned(), json!(cron)))
            .collect::<serde_json::Map<_, _>>(),
    })
}

fn is_local(read: &impl Fn(Setting) -> Option<String>) -> bool {
    read(Setting::Environment).as_deref() == Some(LOCAL_ENVIRONMENT)
}

/// Validated configuration for the auth services.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub secret: AuthSecret,
    pub delivery: EmailDelivery,
}

impl Config {
    /// Reads every setting through `read`, which returns None for an absent setting.
    pub fn from_settings(read: impl Fn(Setting) -> Option<String>) -> Result<Self, ConfigError> {
        let secret = AuthSecret::parse(read(Setting::AuthSecret).as_deref())?;
        let delivery = match read(Setting::EmailDelivery).as_deref() {
            Some(EmailDelivery::RESEND) => EmailDelivery::Resend {
                api_key: match read(Setting::ResendApiKey) {
                    Some(key) if key.starts_with(RESEND_KEY_PREFIX) => key,
                    Some(_) => {
                        return Err(ConfigError::Prefix(
                            Setting::ResendApiKey,
                            RESEND_KEY_PREFIX,
                        ));
                    }
                    None => return Err(ConfigError::Missing(Setting::ResendApiKey)),
                },
                from: read(Setting::EmailFrom)
                    .filter(|from| from.contains('@') && !from.contains(['\r', '\n']))
                    .ok_or(ConfigError::Invalid(Setting::EmailFrom, "a sender address"))?,
            },
            Some(EmailDelivery::LOG) if is_local(&read) => EmailDelivery::Log,
            Some(EmailDelivery::LOG) => {
                return Err(ConfigError::LocalOnly(
                    Setting::EmailDelivery,
                    EmailDelivery::LOG,
                ));
            }
            _ => {
                return Err(ConfigError::OneOf(
                    Setting::EmailDelivery,
                    &[EmailDelivery::RESEND, EmailDelivery::LOG],
                ));
            }
        };
        Ok(Self { secret, delivery })
    }
}

/// Which adapter serves a mock-only provider-backed domain (portfolio, assistant, chat
/// simulation). Market data has its own `MarketProvider`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    /// Deterministic simulation from `crate::mock`. Accepted only in the local environment.
    Mock,
}

impl Provider {
    pub const MOCK: &str = "mock";

    /// Reads a provider setting. Unset means the domain is not configured and its routes
    /// answer 503; an unknown value or a mock outside local development is an error.
    fn from_settings(
        read: &impl Fn(Setting) -> Option<String>,
        setting: Setting,
    ) -> Result<Option<Self>, ConfigError> {
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::MOCK) if is_local(read) => Ok(Some(Self::Mock)),
            Some(Self::MOCK) => Err(ConfigError::LocalOnly(setting, Self::MOCK)),
            Some(_) => Err(ConfigError::OneOf(setting, &[Self::MOCK, "unset"])),
        }
    }
}

/// Which adapter serves market data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarketProvider {
    /// Hyperliquid's public API (`crate::market::hyperliquid`). Accepted in every environment.
    Hyperliquid,
    /// Deterministic simulation from `crate::mock::market`. Accepted only in the local
    /// environment.
    Mock,
}

impl MarketProvider {
    pub const HYPERLIQUID: &str = "hyperliquid";

    fn from_settings(
        read: &impl Fn(Setting) -> Option<String>,
    ) -> Result<Option<Self>, ConfigError> {
        let setting = Setting::MarketData;
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::HYPERLIQUID) => Ok(Some(Self::Hyperliquid)),
            Some(Provider::MOCK) if is_local(read) => Ok(Some(Self::Mock)),
            Some(Provider::MOCK) => Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
            Some(_) => Err(ConfigError::OneOf(
                setting,
                &[Self::HYPERLIQUID, Provider::MOCK, "unset"],
            )),
        }
    }
}

/// Which news source the ingester reads (`NEWS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NewsProvider {
    /// investingLive's public feed (`crate::intelligence::source::INVESTINGLIVE`). Accepted in
    /// every environment.
    Investinglive,
    /// Made-up stories from `crate::mock::news`. Accepted only in the local environment.
    Mock,
}

impl NewsProvider {
    pub const INVESTINGLIVE: &str = FeedId::Investinglive.as_str();

    /// Reads `NEWS`. Unset means no news: the routes answer 503 and the cron reads nothing.
    pub fn from_settings(
        read: impl Fn(Setting) -> Option<String>,
    ) -> Result<Option<Self>, ConfigError> {
        let setting = Setting::News;
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::INVESTINGLIVE) => Ok(Some(Self::Investinglive)),
            Some(Provider::MOCK) if is_local(&read) => Ok(Some(Self::Mock)),
            Some(Provider::MOCK) => Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
            Some(_) => Err(ConfigError::OneOf(
                setting,
                &[Self::INVESTINGLIVE, Provider::MOCK, "unset"],
            )),
        }
    }
}

/// Which positioning reports the positioning runs read (`POSITIONING`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PositioningProvider {
    /// The CFTC's public reports (`crate::intelligence::positioning::report`). Accepted in every
    /// environment.
    Cftc,
    /// Made-up weekly reports from `crate::mock::positioning`. Accepted only in the local
    /// environment.
    Mock,
}

impl PositioningProvider {
    pub const CFTC: &str = "cftc";

    /// Reads `POSITIONING`. Unset means no positioning: its routes answer 503 and its runs read
    /// nothing.
    pub fn from_settings(
        read: impl Fn(Setting) -> Option<String>,
    ) -> Result<Option<Self>, ConfigError> {
        let setting = Setting::Positioning;
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::CFTC) => Ok(Some(Self::Cftc)),
            Some(Provider::MOCK) if is_local(&read) => Ok(Some(Self::Mock)),
            Some(Provider::MOCK) => Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
            Some(_) => Err(ConfigError::OneOf(
                setting,
                &[Self::CFTC, Provider::MOCK, "unset"],
            )),
        }
    }
}

/// Where the meeting runs read the European and Japanese banks' meetings (`MEETINGS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MeetingsProvider {
    /// Each bank's own schedule page (`crate::intelligence::meetings::page`). Accepted in every
    /// environment.
    Banks,
    /// Made-up pages from `crate::mock::meetings`. Accepted only in the local environment.
    Mock,
}

impl MeetingsProvider {
    pub const BANKS: &str = "banks";

    /// Reads `MEETINGS`. Unset means no meetings: the calendar lists the other events and the
    /// runs read nothing.
    pub fn from_settings(
        read: impl Fn(Setting) -> Option<String>,
    ) -> Result<Option<Self>, ConfigError> {
        let setting = Setting::Meetings;
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::BANKS) => Ok(Some(Self::Banks)),
            Some(Provider::MOCK) if is_local(&read) => Ok(Some(Self::Mock)),
            Some(Provider::MOCK) => Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
            Some(_) => Err(ConfigError::OneOf(
                setting,
                &[Self::BANKS, Provider::MOCK, "unset"],
            )),
        }
    }
}

/// Where the economic calendar runs read global macro releases (`ECONOMIC_CALENDAR`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EconomicCalendarProvider {
    /// biquote.io's public economic calendar JSON API. Accepted in every environment.
    Biquote,
    /// Deterministic local economic calendar (`crate::mock::economic`). Accepted only locally.
    Mock,
}

impl EconomicCalendarProvider {
    pub const BIQUOTE: &str = "biquote";

    /// Reads `ECONOMIC_CALENDAR`. Unset falls back to Dexera's built-in schedules and bank
    /// meetings alone.
    pub fn from_settings(
        read: impl Fn(Setting) -> Option<String>,
    ) -> Result<Option<Self>, ConfigError> {
        let setting = Setting::EconomicCalendar;
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some(Self::BIQUOTE) => Ok(Some(Self::Biquote)),
            Some(Provider::MOCK) if is_local(&read) => Ok(Some(Self::Mock)),
            Some(Provider::MOCK) => Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
            Some(_) => Err(ConfigError::OneOf(
                setting,
                &[Self::BIQUOTE, Provider::MOCK, "unset"],
            )),
        }
    }
}

/// Where the model-backed stages call models (`AI_MODELS`, ADR 0029). Off unless set.
#[derive(Clone, PartialEq, Eq)]
pub enum AiProvider {
    /// OpenRouter's free models, with the key in `OPENROUTER_API_KEY`.
    OpenRouter { api_key: String },
    /// Answers from `crate::mock::models`. Accepted only in the local environment.
    Mock,
}

impl AiProvider {
    pub const OPENROUTER: &str = "openrouter";
}

impl fmt::Debug for AiProvider {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OpenRouter { .. } => formatter.write_str("OpenRouter(<redacted>)"),
            Self::Mock => formatter.write_str("Mock"),
        }
    }
}

/// Models for the Intelligence stages: where to call them and how many calls a day may make.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiConfig {
    pub provider: AiProvider,
    pub daily_calls: u32,
}

/// OpenRouter keys start with this.
const OPENROUTER_KEY_PREFIX: &str = "sk-or-";

/// Reads `AI_MODELS`, `OPENROUTER_API_KEY` and `AI_DAILY_CALLS`. Unset `AI_MODELS` means no
/// models: every stage is deterministic, as before ADR 0029.
pub fn ai_models(
    read: impl Fn(Setting) -> Option<String>,
) -> Result<Option<AiConfig>, ConfigError> {
    let setting = Setting::AiModels;
    let provider = match read(setting).as_deref() {
        None | Some("") => return Ok(None),
        Some(AiProvider::OPENROUTER) => match read(Setting::OpenrouterApiKey) {
            Some(key) if key.starts_with(OPENROUTER_KEY_PREFIX) => {
                AiProvider::OpenRouter { api_key: key }
            }
            Some(_) => {
                return Err(ConfigError::Prefix(
                    Setting::OpenrouterApiKey,
                    OPENROUTER_KEY_PREFIX,
                ));
            }
            None => return Err(ConfigError::Missing(Setting::OpenrouterApiKey)),
        },
        Some(Provider::MOCK) if is_local(&read) => AiProvider::Mock,
        Some(Provider::MOCK) => return Err(ConfigError::LocalOnly(setting, Provider::MOCK)),
        Some(_) => {
            return Err(ConfigError::OneOf(
                setting,
                &[AiProvider::OPENROUTER, Provider::MOCK, "unset"],
            ));
        }
    };
    let daily_calls = match read(Setting::AiDailyCalls).as_deref() {
        None | Some("") => DEFAULT_CALLS_PER_DAY,
        Some(value) => value
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|calls| (1..=MAX_CALLS_PER_DAY).contains(calls))
            .ok_or(ConfigError::Range(
                Setting::AiDailyCalls,
                1,
                MAX_CALLS_PER_DAY,
            ))?,
    };
    Ok(Some(AiConfig {
        provider,
        daily_calls,
    }))
}

/// How much market history the ingester stores (`MARKET_HISTORY`): `lean` (the default), or
/// `full` once the market history plan's migration and backfill are done.
pub fn market_history(
    read: impl Fn(Setting) -> Option<String>,
) -> Result<HistoryMode, ConfigError> {
    let setting = Setting::MarketHistory;
    match read(setting).as_deref() {
        None | Some("") => Ok(HistoryMode::default()),
        Some(mode) => HistoryMode::parse(mode).ok_or(ConfigError::OneOf(
            setting,
            &[HistoryMode::LEAN, HistoryMode::FULL, "unset"],
        )),
    }
}

/// Where people sign in. Wallet messages name it and nothing a request says replaces it, so a
/// signature made for another site proves nothing here.
pub fn site_origin(
    read: impl Fn(Setting) -> Option<String>,
) -> Result<Option<SiteOrigin>, ConfigError> {
    let setting = Setting::SiteOrigin;
    match read(setting).as_deref() {
        None | Some("") => Ok(None),
        Some(value) => SiteOrigin::parse(value, is_local(&read))
            .map(Some)
            .ok_or(ConfigError::Invalid(setting, "an https origin")),
    }
}

/// The provider of each provider-backed domain. Each is configured on its own, so an error in
/// one leaves the other serving.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Providers {
    pub market: Result<Option<MarketProvider>, ConfigError>,
    pub portfolio: Result<Option<Provider>, ConfigError>,
    /// The assistant reads its evidence from market data, so it needs a market provider.
    pub assistant: Result<Option<Provider>, ConfigError>,
    /// Simulated people chatting in simulated rooms. Only a mock exists.
    pub chat_simulation: Result<Option<Provider>, ConfigError>,
}

impl Providers {
    pub fn from_settings(read: impl Fn(Setting) -> Option<String>) -> Self {
        let market = MarketProvider::from_settings(&read);
        let portfolio = match Provider::from_settings(&read, Setting::PortfolioData) {
            Ok(Some(_)) if !matches!(market, Ok(Some(_))) => Err(ConfigError::Requires(
                Setting::PortfolioData,
                Setting::MarketData,
            )),
            portfolio => portfolio,
        };
        let assistant = match Provider::from_settings(&read, Setting::Assistant) {
            Ok(Some(_)) if !matches!(market, Ok(Some(_))) => Err(ConfigError::Requires(
                Setting::Assistant,
                Setting::MarketData,
            )),
            assistant => assistant,
        };
        Self {
            market,
            portfolio,
            assistant,
            chat_simulation: Provider::from_settings(&read, Setting::ChatSimulation),
        }
    }
}

/// Key for code, client and other keyed digests. Never logged or serialized.
#[derive(Clone, PartialEq, Eq)]
pub struct AuthSecret(Vec<u8>);

impl AuthSecret {
    pub const MIN_BYTES: usize = 32;

    pub fn parse(value: Option<&str>) -> Result<Self, ConfigError> {
        let value = value.ok_or(ConfigError::Missing(Setting::AuthSecret))?;
        if value.len() < Self::MIN_BYTES {
            return Err(ConfigError::TooShort(Setting::AuthSecret, Self::MIN_BYTES));
        }
        Ok(Self(value.as_bytes().to_vec()))
    }

    pub(crate) fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

impl fmt::Debug for AuthSecret {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("AuthSecret(<redacted>)")
    }
}

/// How sign-in codes leave the API.
#[derive(Clone, PartialEq, Eq)]
pub enum EmailDelivery {
    /// Resend's HTTP API. `from` must use the verified sending domain.
    Resend { api_key: String, from: String },
    /// Writes codes to the local log. Accepted only in the local environment.
    Log,
}

impl EmailDelivery {
    pub const RESEND: &str = "resend";
    pub const LOG: &str = "log";
}

impl fmt::Debug for EmailDelivery {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Resend { from, .. } => formatter
                .debug_struct("Resend")
                .field("from", from)
                .finish_non_exhaustive(),
            Self::Log => formatter.write_str("Log"),
        }
    }
}

/// Why configuration was refused. It names settings and accepted values, never the value read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConfigError {
    Missing(Setting),
    /// The setting must be the described kind of value.
    Invalid(Setting, &'static str),
    /// The setting must be one of these values.
    OneOf(Setting, &'static [&'static str]),
    /// The setting must start with this prefix.
    Prefix(Setting, &'static str),
    /// The setting must hold at least this many bytes.
    TooShort(Setting, usize),
    /// The setting must be a whole number in this range, inclusive.
    Range(Setting, u32, u32),
    /// This value of the setting is accepted only in local development.
    LocalOnly(Setting, &'static str),
    /// The first setting needs the second one configured.
    Requires(Setting, Setting),
    /// A Worker binding is missing.
    Binding(&'static str),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::Missing(setting) => write!(formatter, "{} is not configured", setting.name()),
            Self::Invalid(setting, kind) => write!(formatter, "{} must be {kind}", setting.name()),
            Self::Range(setting, least, most) => write!(
                formatter,
                "{} must be a whole number from {least} to {most}",
                setting.name()
            ),
            Self::OneOf(setting, values) => {
                write!(
                    formatter,
                    "{} must be {}",
                    setting.name(),
                    values.join(" or ")
                )
            }
            Self::Prefix(setting, prefix) => {
                write!(formatter, "{} must start with {prefix}", setting.name())
            }
            Self::TooShort(setting, bytes) => {
                write!(
                    formatter,
                    "{} must contain at least {bytes} bytes",
                    setting.name()
                )
            }
            Self::LocalOnly(setting, value) => write!(
                formatter,
                "{}={value} is only allowed when {}={LOCAL_ENVIRONMENT}",
                setting.name(),
                Setting::Environment.name()
            ),
            Self::Requires(setting, needed) => {
                write!(formatter, "{} needs {}", setting.name(), needed.name())
            }
            Self::Binding(binding) => write!(formatter, "the {binding} binding is missing"),
        }
    }
}

impl Error for ConfigError {}

#[cfg(test)]
mod tests {
    use super::*;

    fn reader(settings: &[(Setting, &str)]) -> impl Fn(Setting) -> Option<String> {
        let settings = settings.to_vec();
        move |wanted| {
            settings
                .iter()
                .find(|(setting, _)| *setting == wanted)
                .map(|(_, value)| (*value).to_owned())
        }
    }

    fn config(settings: &[(Setting, &str)]) -> Result<Config, ConfigError> {
        Config::from_settings(reader(settings))
    }

    const SECRET: (Setting, &str) = (Setting::AuthSecret, "s-s-s-s-s-s-s-s-s-s-s-s-s-s-s-s-s");

    #[test]
    fn news_is_investinglive_anywhere_and_the_mock_only_locally() {
        let read = |settings: &[(Setting, &str)]| NewsProvider::from_settings(reader(settings));
        assert_eq!(read(&[]).unwrap(), None);
        assert_eq!(read(&[(Setting::News, "")]).unwrap(), None);
        assert_eq!(
            read(&[(Setting::News, NewsProvider::INVESTINGLIVE)]).unwrap(),
            Some(NewsProvider::Investinglive)
        );
        assert_eq!(
            read(&[
                (Setting::News, Provider::MOCK),
                (Setting::Environment, "local")
            ])
            .unwrap(),
            Some(NewsProvider::Mock)
        );
        assert!(read(&[(Setting::News, Provider::MOCK)]).is_err());
        assert!(read(&[(Setting::News, "rss")]).is_err());
    }

    #[test]
    fn models_are_off_unless_configured_and_need_a_key() {
        let read = |settings: &[(Setting, &str)]| ai_models(reader(settings));
        assert_eq!(read(&[]).unwrap(), None);
        assert_eq!(read(&[(Setting::AiModels, "")]).unwrap(), None);
        assert_eq!(
            read(&[(Setting::AiModels, "openrouter")]),
            Err(ConfigError::Missing(Setting::OpenrouterApiKey))
        );
        assert!(
            read(&[
                (Setting::AiModels, "openrouter"),
                (Setting::OpenrouterApiKey, "not-a-key")
            ])
            .is_err()
        );
        let config = read(&[
            (Setting::AiModels, "openrouter"),
            (Setting::OpenrouterApiKey, "sk-or-v1-test"),
        ])
        .unwrap()
        .unwrap();
        assert_eq!(
            config.daily_calls,
            crate::ai::allowance::DEFAULT_CALLS_PER_DAY
        );
        assert!(
            !format!("{config:?}").contains("sk-or"),
            "the key is never printed"
        );
        assert_eq!(
            read(&[
                (Setting::AiModels, "mock"),
                (Setting::Environment, "local"),
                (Setting::AiDailyCalls, "900"),
            ])
            .unwrap(),
            Some(AiConfig {
                provider: AiProvider::Mock,
                daily_calls: 900
            })
        );
        assert!(read(&[(Setting::AiModels, "mock")]).is_err());
        for calls in ["0", "951", "many"] {
            assert!(
                read(&[
                    (Setting::AiModels, "mock"),
                    (Setting::Environment, "local"),
                    (Setting::AiDailyCalls, calls),
                ])
                .is_err()
            );
        }
        assert!(Setting::OpenrouterApiKey.is_secret());
        assert!(
            !Setting::OpenrouterApiKey.is_synced(),
            "deploys never require it"
        );
    }

    #[test]
    fn positioning_is_the_cftc_anywhere_and_the_mock_only_locally() {
        let read =
            |settings: &[(Setting, &str)]| PositioningProvider::from_settings(reader(settings));
        assert_eq!(read(&[]).unwrap(), None);
        assert_eq!(
            read(&[(Setting::Positioning, PositioningProvider::CFTC)]).unwrap(),
            Some(PositioningProvider::Cftc)
        );
        assert_eq!(
            read(&[
                (Setting::Positioning, Provider::MOCK),
                (Setting::Environment, "local")
            ])
            .unwrap(),
            Some(PositioningProvider::Mock)
        );
        assert!(read(&[(Setting::Positioning, Provider::MOCK)]).is_err());
        assert!(read(&[(Setting::Positioning, "cot")]).is_err());
    }

    #[test]
    fn secrets_must_be_present_and_long_enough() {
        assert!(AuthSecret::parse(None).is_err());
        assert_eq!(
            AuthSecret::parse(Some("short"))
                .map(drop)
                .unwrap_err()
                .to_string(),
            "AUTH_SECRET must contain at least 32 bytes"
        );
        assert!(!format!("{:?}", AuthSecret::parse(Some(&"x".repeat(40))).unwrap()).contains('x'));
        let missing = config(&[(Setting::EmailDelivery, EmailDelivery::LOG)]);
        assert_eq!(missing, Err(ConfigError::Missing(Setting::AuthSecret)));
        assert_eq!(
            missing.unwrap_err().to_string(),
            "AUTH_SECRET is not configured"
        );
    }

    #[test]
    fn resend_needs_a_key_and_a_single_line_sender() {
        let resend = |key: Option<&'static str>, from: Option<&'static str>| {
            let mut settings = vec![SECRET, (Setting::EmailDelivery, EmailDelivery::RESEND)];
            settings.extend(key.map(|key| (Setting::ResendApiKey, key)));
            settings.extend(from.map(|from| (Setting::EmailFrom, from)));
            config(&settings)
        };
        assert!(resend(None, Some("a@send.usedexera.com")).is_err());
        assert_eq!(
            resend(Some("key"), Some("a@send.usedexera.com"))
                .unwrap_err()
                .to_string(),
            "RESEND_API_KEY must start with re_"
        );
        assert!(resend(Some("re_key"), None).is_err());
        assert!(resend(Some("re_key"), Some("a@b\r\nBcc: x@y")).is_err());
        let delivery = resend(Some("re_secret"), Some("Dexera <auth@send.usedexera.com>"))
            .unwrap()
            .delivery;
        assert!(!format!("{delivery:?}").contains("re_secret"));
    }

    #[test]
    fn mock_providers_are_local_only_and_the_assistant_needs_market_data() {
        let providers = |settings: &[(Setting, &str)]| Providers::from_settings(reader(settings));
        let local = (Setting::Environment, LOCAL_ENVIRONMENT);
        let both = providers(&[
            local,
            (Setting::MarketData, Provider::MOCK),
            (Setting::Assistant, Provider::MOCK),
        ]);
        assert_eq!(both.market, Ok(Some(MarketProvider::Mock)));
        assert_eq!(both.assistant, Ok(Some(Provider::Mock)));
        let production = providers(&[
            (Setting::Environment, "production"),
            (Setting::MarketData, Provider::MOCK),
        ]);
        assert_eq!(
            production.market.unwrap_err().to_string(),
            "MARKET_DATA=mock is only allowed when DEXERA_ENVIRONMENT=local"
        );
        assert_eq!(
            providers(&[local, (Setting::MarketData, "live")])
                .market
                .unwrap_err()
                .to_string(),
            "MARKET_DATA must be hyperliquid or mock or unset"
        );
        for environment in ["production", LOCAL_ENVIRONMENT, ""] {
            let live = providers(&[
                (Setting::Environment, environment),
                (Setting::MarketData, MarketProvider::HYPERLIQUID),
                (Setting::Assistant, Provider::MOCK),
            ]);
            assert_eq!(live.market, Ok(Some(MarketProvider::Hyperliquid)));
            // The assistant is still a mock, and mocks stay local.
            assert_eq!(live.assistant.is_ok(), environment == LOCAL_ENVIRONMENT);
        }
        assert_eq!(
            providers(&[local, (Setting::MarketData, "")]).market,
            Ok(None)
        );
        let alone = providers(&[local, (Setting::Assistant, Provider::MOCK)]);
        assert_eq!(alone.market, Ok(None));
        assert_eq!(
            alone.assistant.unwrap_err().to_string(),
            "ASSISTANT needs MARKET_DATA"
        );
        assert_eq!(providers(&[]).assistant, Ok(None));
        assert_eq!(providers(&[]).chat_simulation, Ok(None));
        assert_eq!(
            providers(&[
                (Setting::Environment, "production"),
                (Setting::ChatSimulation, Provider::MOCK)
            ])
            .chat_simulation
            .unwrap_err()
            .to_string(),
            "CHAT_SIMULATION=mock is only allowed when DEXERA_ENVIRONMENT=local"
        );
    }

    #[test]
    fn portfolio_requires_local_mock_market_and_cannot_activate_in_deployments() {
        assert_eq!(Providers::from_settings(reader(&[])).portfolio, Ok(None));
        for environment in ["production", "staging", ""] {
            let providers = Providers::from_settings(reader(&[
                (Setting::Environment, environment),
                (Setting::PortfolioData, Provider::MOCK),
            ]));
            assert!(providers.portfolio.is_err());
        }
        assert!(
            Providers::from_settings(reader(&[
                (Setting::Environment, LOCAL_ENVIRONMENT),
                (Setting::PortfolioData, Provider::MOCK)
            ]))
            .portfolio
            .is_err()
        );
        assert!(
            Providers::from_settings(reader(&[
                (Setting::Environment, LOCAL_ENVIRONMENT),
                (Setting::PortfolioData, "live")
            ]))
            .portfolio
            .is_err()
        );
    }

    #[test]
    fn market_history_is_lean_unless_full() {
        let mode = |value: &'static str| market_history(reader(&[(Setting::MarketHistory, value)]));
        assert_eq!(market_history(reader(&[])), Ok(HistoryMode::Lean));
        assert_eq!(mode(""), Ok(HistoryMode::Lean));
        assert_eq!(mode("lean"), Ok(HistoryMode::Lean));
        assert_eq!(mode("full"), Ok(HistoryMode::Full));
        assert_eq!(
            mode("paid").unwrap_err().to_string(),
            "MARKET_HISTORY must be lean or full or unset"
        );
    }

    #[test]
    fn log_delivery_is_local_only() {
        let log = |environment: &'static str| {
            config(&[
                SECRET,
                (Setting::EmailDelivery, EmailDelivery::LOG),
                (Setting::Environment, environment),
            ])
        };
        assert_eq!(
            log(LOCAL_ENVIRONMENT).map(|config| config.delivery),
            Ok(EmailDelivery::Log)
        );
        assert!(log("production").is_err());
        assert!(config(&[SECRET, (Setting::EmailDelivery, EmailDelivery::LOG)]).is_err());
        assert_eq!(
            config(&[SECRET]).unwrap_err().to_string(),
            "EMAIL_DELIVERY must be resend or log"
        );
    }

    /// The dev runner starts the API with exactly these settings and a random secret.
    #[test]
    fn local_settings_configure_every_domain() {
        let mut settings = LOCAL_SETTINGS.to_vec();
        settings.push(SECRET);
        assert_eq!(config(&settings).unwrap().delivery, EmailDelivery::Log);
        let providers = Providers::from_settings(reader(&settings));
        assert_eq!(providers.market, Ok(Some(MarketProvider::Hyperliquid)));
        assert_eq!(providers.assistant, Ok(Some(Provider::Mock)));
        assert_eq!(providers.portfolio, Ok(Some(Provider::Mock)));
        assert_eq!(providers.chat_simulation, Ok(Some(Provider::Mock)));
    }

    #[test]
    fn the_manifest_lists_every_setting_once() {
        let manifest = manifest();
        let listed: Vec<&str> = ["variables", "secrets", "optional_secrets"]
            .iter()
            .flat_map(|kind| manifest[kind].as_array().unwrap())
            .map(|name| name.as_str().unwrap())
            .collect();
        assert_eq!(listed.len(), Setting::ALL.len());
        for setting in Setting::ALL {
            assert!(listed.contains(&setting.name()), "{}", setting.name());
        }
        assert_eq!(
            manifest["local"]["MARKET_DATA"],
            MarketProvider::HYPERLIQUID
        );
    }
}
