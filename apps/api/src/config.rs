use std::{error::Error, fmt};

/// Key for code, client and other keyed digests. Never logged or serialized.
#[derive(Clone)]
pub struct AuthSecret(Vec<u8>);

impl AuthSecret {
    const MIN_BYTES: usize = 32;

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
    /// Writes codes to the local log. Accepted only when the environment is `local`.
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

/// Raw configuration values as read from Worker variables and secrets.
#[derive(Default)]
pub struct DeliveryValues<'a> {
    pub mode: Option<&'a str>,
    pub environment: Option<&'a str>,
    pub resend_api_key: Option<&'a str>,
    pub from: Option<&'a str>,
}

impl EmailDelivery {
    pub fn parse(values: DeliveryValues<'_>) -> Result<Self, ConfigError> {
        match values.mode {
            Some("resend") => {
                let api_key = values
                    .resend_api_key
                    .filter(|key| key.starts_with("re_"))
                    .ok_or(ConfigError("RESEND_API_KEY is not configured"))?;
                let from = values
                    .from
                    .filter(|from| from.contains('@') && !from.contains(['\r', '\n']))
                    .ok_or(ConfigError("EMAIL_FROM must be a sender address"))?;
                Ok(Self::Resend {
                    api_key: api_key.to_owned(),
                    from: from.to_owned(),
                })
            }
            Some("log") if values.environment == Some("local") => Ok(Self::Log),
            Some("log") => Err(ConfigError(
                "EMAIL_DELIVERY=log is only allowed when DEXERA_ENVIRONMENT=local",
            )),
            _ => Err(ConfigError("EMAIL_DELIVERY must be resend or log")),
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
