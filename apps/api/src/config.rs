//! Runtime configuration read from Worker variables and secrets, validated before any request
//! is served. Errors name the setting only; values are never logged.

use std::{error::Error, fmt};

/// Every setting the API reads. Variables live in `wrangler.jsonc`; secrets are synced by the
/// deploy script and, locally, written by the dev runner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Setting {
    Environment,
    EmailDelivery,
    EmailFrom,
    AuthSecret,
    ResendApiKey,
    MarketData,
    Assistant,
}

impl Setting {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Environment => "DEXERA_ENVIRONMENT",
            Self::EmailDelivery => "EMAIL_DELIVERY",
            Self::EmailFrom => "EMAIL_FROM",
            Self::AuthSecret => "AUTH_SECRET",
            Self::ResendApiKey => "RESEND_API_KEY",
            Self::MarketData => "MARKET_DATA",
            Self::Assistant => "ASSISTANT",
        }
    }

    /// Secrets are read from the Worker's secret store rather than plain variables.
    pub const fn is_secret(self) -> bool {
        matches!(self, Self::AuthSecret | Self::ResendApiKey)
    }
}

/// The only environment that may print sign-in codes instead of emailing them.
const LOCAL_ENVIRONMENT: &str = "local";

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
            Some("resend") => EmailDelivery::Resend {
                api_key: read(Setting::ResendApiKey)
                    .filter(|key| key.starts_with("re_"))
                    .ok_or(ConfigError("RESEND_API_KEY is not configured"))?,
                from: read(Setting::EmailFrom)
                    .filter(|from| from.contains('@') && !from.contains(['\r', '\n']))
                    .ok_or(ConfigError("EMAIL_FROM must be a sender address"))?,
            },
            Some("log") if read(Setting::Environment).as_deref() == Some(LOCAL_ENVIRONMENT) => {
                EmailDelivery::Log
            }
            Some("log") => {
                return Err(ConfigError(
                    "EMAIL_DELIVERY=log is only allowed when DEXERA_ENVIRONMENT=local",
                ));
            }
            _ => return Err(ConfigError("EMAIL_DELIVERY must be resend or log")),
        };
        Ok(Self { secret, delivery })
    }
}

/// Which adapter serves a provider-backed domain (market data, assistant).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    /// Deterministic simulation from `crate::mock`. Accepted only in the local environment.
    Mock,
}

impl Provider {
    /// Reads a provider setting. Unset means the domain is not configured and its routes
    /// answer 503; an unknown value or a mock outside local development is an error.
    pub fn from_settings(
        read: impl Fn(Setting) -> Option<String>,
        setting: Setting,
    ) -> Result<Option<Self>, ConfigError> {
        match read(setting).as_deref() {
            None | Some("") => Ok(None),
            Some("mock") if read(Setting::Environment).as_deref() == Some(LOCAL_ENVIRONMENT) => {
                Ok(Some(Self::Mock))
            }
            Some("mock") => Err(ConfigError(match setting {
                Setting::MarketData => {
                    "MARKET_DATA=mock is only allowed when DEXERA_ENVIRONMENT=local"
                }
                _ => "ASSISTANT=mock is only allowed when DEXERA_ENVIRONMENT=local",
            })),
            Some(_) => Err(ConfigError(match setting {
                Setting::MarketData => "MARKET_DATA must be mock or unset",
                _ => "ASSISTANT must be mock or unset",
            })),
        }
    }
}

/// Key for code, client and other keyed digests. Never logged or serialized.
#[derive(Clone, PartialEq, Eq)]
pub struct AuthSecret(Vec<u8>);

impl AuthSecret {
    pub const MIN_BYTES: usize = 32;

    pub fn parse(value: Option<&str>) -> Result<Self, ConfigError> {
        let value = value.ok_or(ConfigError("AUTH_SECRET is not configured"))?;
        if value.len() < Self::MIN_BYTES {
            return Err(ConfigError("AUTH_SECRET must contain at least 32 bytes"));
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConfigError(pub &'static str);

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0)
    }
}

impl Error for ConfigError {}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(settings: &[(Setting, &str)]) -> Result<Config, ConfigError> {
        Config::from_settings(|wanted| {
            settings
                .iter()
                .find(|(setting, _)| *setting == wanted)
                .map(|(_, value)| (*value).to_owned())
        })
    }

    const SECRET: (Setting, &str) = (Setting::AuthSecret, "s-s-s-s-s-s-s-s-s-s-s-s-s-s-s-s-s");

    #[test]
    fn secrets_must_be_present_and_long_enough() {
        assert!(AuthSecret::parse(None).is_err());
        assert!(AuthSecret::parse(Some("short")).is_err());
        assert!(!format!("{:?}", AuthSecret::parse(Some(&"x".repeat(40))).unwrap()).contains('x'));
        let missing = config(&[(Setting::EmailDelivery, "log")]);
        assert_eq!(missing, Err(ConfigError("AUTH_SECRET is not configured")));
    }

    #[test]
    fn resend_needs_a_key_and_a_single_line_sender() {
        let resend = |key: Option<&'static str>, from: Option<&'static str>| {
            let mut settings = vec![SECRET, (Setting::EmailDelivery, "resend")];
            settings.extend(key.map(|key| (Setting::ResendApiKey, key)));
            settings.extend(from.map(|from| (Setting::EmailFrom, from)));
            config(&settings)
        };
        assert!(resend(None, Some("a@send.usedexera.com")).is_err());
        assert!(resend(Some("key"), Some("a@send.usedexera.com")).is_err());
        assert!(resend(Some("re_key"), None).is_err());
        assert!(resend(Some("re_key"), Some("a@b\r\nBcc: x@y")).is_err());
        let delivery = resend(Some("re_secret"), Some("Dexera <auth@send.usedexera.com>"))
            .unwrap()
            .delivery;
        assert!(!format!("{delivery:?}").contains("re_secret"));
    }

    #[test]
    fn mock_providers_are_local_only() {
        let provider = |value: &'static str, environment: &'static str| {
            Provider::from_settings(
                |wanted| {
                    [
                        (Setting::MarketData, value),
                        (Setting::Environment, environment),
                    ]
                    .into_iter()
                    .find(|(setting, _)| *setting == wanted)
                    .map(|(_, value)| value.to_owned())
                },
                Setting::MarketData,
            )
        };
        assert_eq!(provider("mock", "local"), Ok(Some(Provider::Mock)));
        assert_eq!(provider("", "production"), Ok(None));
        assert!(provider("mock", "production").is_err());
        assert!(provider("live", "local").is_err());
        assert_eq!(
            Provider::from_settings(|_| None, Setting::Assistant),
            Ok(None)
        );
    }

    #[test]
    fn log_delivery_is_local_only() {
        let log = |environment: &'static str| {
            config(&[
                SECRET,
                (Setting::EmailDelivery, "log"),
                (Setting::Environment, environment),
            ])
        };
        assert_eq!(
            log("local").map(|config| config.delivery),
            Ok(EmailDelivery::Log)
        );
        assert!(log("production").is_err());
        assert!(config(&[SECRET, (Setting::EmailDelivery, "log")]).is_err());
        assert!(config(&[SECRET]).is_err());
    }
}
