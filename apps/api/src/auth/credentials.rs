//! Credential values and the digests that represent them at rest.
//!
//! Each type is validated once, where it enters the API, so handlers and storage only see
//! well-formed values. Codes and session tokens never reach storage or logs; only digests do.

use std::{
    borrow::Cow,
    fmt,
    net::{IpAddr, Ipv6Addr},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{KeyInit, Mac};
use serde::Serialize;
use sha2::{Digest, Sha256};
use utoipa::{
    PartialSchema, ToSchema,
    openapi::{ObjectBuilder, RefOr, Schema, Type},
};

use crate::{config::AuthSecret, store::CodeId};

type HmacSha256 = hmac::Hmac<Sha256>;

/// Schema for a string component. Constraints come from the Rust constants that enforce them.
fn string_schema() -> ObjectBuilder {
    ObjectBuilder::new().schema_type(Type::String)
}

macro_rules! named_schema {
    ($type:ty, $name:literal, $schema:expr) => {
        impl PartialSchema for $type {
            fn schema() -> RefOr<Schema> {
                $schema.into()
            }
        }

        impl ToSchema for $type {
            fn name() -> Cow<'static, str> {
                Cow::Borrowed($name)
            }
        }
    };
}

/// A lowercased address in the common dot-atom form.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct EmailAddress(String);

impl EmailAddress {
    pub const MAX_LEN: usize = 254;
    const MAX_LOCAL_LEN: usize = 64;
    const MAX_LABEL_LEN: usize = 63;
    const LOCAL_SYMBOLS: &str = "!#$%&'*+/=?^_`{|}~.-";

    /// Trims, lowercases and validates an address typed by a person.
    pub fn parse(value: &str) -> Option<Self> {
        let email = value.trim().to_ascii_lowercase();
        if email.len() > Self::MAX_LEN || !email.is_ascii() {
            return None;
        }
        let (local, domain) = email.split_once('@')?;
        let local_ok = !local.is_empty()
            && local.len() <= Self::MAX_LOCAL_LEN
            && !local.starts_with('.')
            && !local.ends_with('.')
            && !local.contains("..")
            && local
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || Self::LOCAL_SYMBOLS.contains(c));
        let labels: Vec<&str> = domain.split('.').collect();
        let domain_ok = labels.len() >= 2
            && labels.iter().all(|label| {
                !label.is_empty()
                    && label.len() <= Self::MAX_LABEL_LEN
                    && !label.starts_with('-')
                    && !label.ends_with('-')
                    && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            })
            && labels.last().is_some_and(|tld| tld.len() >= 2);
        (local_ok && domain_ok).then_some(Self(email))
    }

    /// Rebuilds an address read from storage, which only holds parsed addresses.
    #[cfg_attr(
        not(target_arch = "wasm32"),
        allow(dead_code, reason = "used by the D1 adapter")
    )]
    pub(crate) fn from_stored(value: String) -> Self {
        Self(value)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

named_schema!(
    EmailAddress,
    "EmailAddress",
    string_schema()
        .max_length(Some(EmailAddress::MAX_LEN))
        .examples(["name@example.com"])
);

/// A six digit sign-in code. Its `Debug` output is redacted.
#[derive(Clone, PartialEq, Eq)]
pub struct EmailCode(String);

impl EmailCode {
    pub const LEN: usize = 6;
    const SPACE: u32 = 10_u32.pow(Self::LEN as u32);

    /// A uniformly distributed code from the platform CSPRNG.
    pub fn generate() -> Result<Self, getrandom::Error> {
        // Rejection sampling keeps every code equally likely.
        const LIMIT: u32 = u32::MAX - (u32::MAX % EmailCode::SPACE);
        loop {
            let mut bytes = [0_u8; 4];
            getrandom::fill(&mut bytes)?;
            let value = u32::from_le_bytes(bytes);
            if value < LIMIT {
                return Ok(Self(format!(
                    "{:0width$}",
                    value % Self::SPACE,
                    width = Self::LEN
                )));
            }
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        (value.len() == Self::LEN && value.bytes().all(|byte| byte.is_ascii_digit()))
            .then(|| Self(value.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for EmailCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("EmailCode(<redacted>)")
    }
}

named_schema!(
    EmailCode,
    "EmailCode",
    string_schema().pattern(Some(format!("^[0-9]{{{}}}$", EmailCode::LEN)))
);

/// A bearer session token: 256 random bits, base64url without padding. `Debug` is redacted.
#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct SessionToken(String);

impl SessionToken {
    const BYTES: usize = 32;
    pub const LEN: usize = (Self::BYTES * 4).div_ceil(3);

    pub fn generate() -> Result<Self, getrandom::Error> {
        let mut bytes = [0_u8; Self::BYTES];
        getrandom::fill(&mut bytes)?;
        Ok(Self(URL_SAFE_NO_PAD.encode(bytes)))
    }

    pub fn parse(value: &str) -> Option<Self> {
        (value.len() == Self::LEN
            && value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .then(|| Self(value.to_owned()))
    }

    /// Tokens carry 256 random bits, so an unkeyed digest protects them at rest.
    pub fn digest(&self) -> TokenDigest {
        TokenDigest(hex::encode(Sha256::digest(self.0.as_bytes())))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SessionToken {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("SessionToken(<redacted>)")
    }
}

named_schema!(
    SessionToken,
    "SessionToken",
    string_schema()
        .pattern(Some(format!("^[A-Za-z0-9_-]{{{}}}$", SessionToken::LEN)))
        .description(Some(
            "Bearer session token. Store it only in an HttpOnly cookie."
        ))
);

macro_rules! stored_digest {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, Hash)]
        pub struct $name(String);

        impl $name {
            pub fn as_str(&self) -> &str {
                &self.0
            }
        }
    };
}

stored_digest!(
    /// Keyed digest binding a code to its record id and address.
    CodeDigest
);
stored_digest!(
    /// Keyed, truncated digest of the visitor's IP address, used only for rate limits.
    ClientDigest
);
stored_digest!(
    /// SHA-256 of a session token.
    TokenDigest
);

const CODE_PURPOSE: &str = "email-code-v1";
const CLIENT_PURPOSE: &str = "client-v1";
/// Bytes kept from the client digest: enough to separate visitors, too few to reverse.
const CLIENT_DIGEST_BYTES: usize = 16;
/// IPv6 clients are grouped by their /64 network: one subscriber usually holds a whole /64, so
/// rotating the interface identifier must not create a new rate-limit bucket.
const IPV6_NETWORK_SEGMENTS: usize = 4;

fn keyed(secret: &AuthSecret, purpose: &str, parts: &[&str]) -> HmacSha256 {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(purpose.as_bytes());
    for part in parts {
        mac.update(b"\0");
        mac.update(part.as_bytes());
    }
    mac
}

fn code_mac(
    secret: &AuthSecret,
    id: &CodeId,
    email: &EmailAddress,
    code: &EmailCode,
) -> HmacSha256 {
    keyed(
        secret,
        CODE_PURPOSE,
        &[&id.to_string(), email.as_str(), code.as_str()],
    )
}

impl CodeDigest {
    /// Rebuilds a digest read from storage.
    #[cfg_attr(
        not(target_arch = "wasm32"),
        allow(dead_code, reason = "used by the D1 adapter")
    )]
    pub(crate) fn from_stored(value: String) -> Self {
        Self(value)
    }

    pub fn new(secret: &AuthSecret, id: &CodeId, email: &EmailAddress, code: &EmailCode) -> Self {
        Self(hex::encode(
            code_mac(secret, id, email, code).finalize().into_bytes(),
        ))
    }

    /// Constant-time comparison against a submitted code.
    pub fn matches(
        &self,
        secret: &AuthSecret,
        id: &CodeId,
        email: &EmailAddress,
        code: &EmailCode,
    ) -> bool {
        hex::decode(&self.0).is_ok_and(|expected| {
            code_mac(secret, id, email, code)
                .verify_slice(&expected)
                .is_ok()
        })
    }
}

impl ClientDigest {
    /// None when the client value is not an IP address; requests are then limited by address
    /// only. IPv6 addresses are reduced to their /64 network first.
    pub fn new(secret: &AuthSecret, client: &str) -> Option<Self> {
        let network = match client.trim().parse::<IpAddr>().ok()? {
            IpAddr::V6(address) => match address.to_ipv4_mapped() {
                Some(mapped) => mapped.to_string(),
                None => {
                    let mut segments = address.segments();
                    segments[IPV6_NETWORK_SEGMENTS..].fill(0);
                    format!("{}/64", Ipv6Addr::from(segments))
                }
            },
            IpAddr::V4(address) => address.to_string(),
        };
        let digest = keyed(secret, CLIENT_PURPOSE, &[&network])
            .finalize()
            .into_bytes();
        Some(Self(hex::encode(&digest[..CLIENT_DIGEST_BYTES])))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secret(fill: &str) -> AuthSecret {
        AuthSecret::parse(Some(&fill.repeat(32))).unwrap()
    }

    #[test]
    fn addresses_are_normalized_and_validated() {
        assert_eq!(
            EmailAddress::parse("  Name.Last+tag@Example.COM ").map(|email| email.0),
            Some("name.last+tag@example.com".into())
        );
        for invalid in [
            "",
            "name",
            "name@",
            "@example.com",
            "name@example",
            "name@example.c",
            "na me@example.com",
            "name..last@example.com",
            ".name@example.com",
            "name@-example.com",
            "name@exa_mple.com",
            "\"quoted\"@example.com",
            "näme@example.com",
            "a@b@example.com",
        ] {
            assert_eq!(EmailAddress::parse(invalid), None, "{invalid:?}");
        }
        let long_local = format!("{}@example.com", "a".repeat(65));
        assert_eq!(EmailAddress::parse(&long_local), None);
    }

    #[test]
    fn codes_are_six_digits_and_redacted() {
        for _ in 0..200 {
            let code = EmailCode::generate().unwrap();
            assert!(
                EmailCode::parse(code.as_str()).is_some(),
                "{}",
                code.as_str()
            );
        }
        for invalid in ["12345", "12345a", "1234567", "１２３４５６"] {
            assert!(EmailCode::parse(invalid).is_none(), "{invalid:?}");
        }
        assert!(!format!("{:?}", EmailCode::parse("123456").unwrap()).contains("123456"));
    }

    #[test]
    fn code_digests_bind_id_address_and_secret() {
        let id = CodeId::new();
        let email = EmailAddress::parse("a@example.com").unwrap();
        let code = EmailCode::parse("123456").unwrap();
        let digest = CodeDigest::new(&secret("s"), &id, &email, &code);
        assert!(digest.matches(&secret("s"), &id, &email, &code));
        assert!(!digest.matches(&secret("t"), &id, &email, &code));
        assert!(!digest.matches(&secret("s"), &CodeId::new(), &email, &code));
        let other_email = EmailAddress::parse("b@example.com").unwrap();
        assert!(!digest.matches(&secret("s"), &id, &other_email, &code));
        let other_code = EmailCode::parse("123457").unwrap();
        assert!(!digest.matches(&secret("s"), &id, &email, &other_code));
        let corrupt = CodeDigest::from_stored("zz".into());
        assert!(!corrupt.matches(&secret("s"), &id, &email, &code));
    }

    #[test]
    fn session_tokens_are_random_url_safe_and_redacted() {
        let first = SessionToken::generate().unwrap();
        assert_ne!(first, SessionToken::generate().unwrap());
        assert_eq!(first.as_str().len(), SessionToken::LEN);
        assert_eq!(SessionToken::parse(first.as_str()), Some(first.clone()));
        assert_eq!(SessionToken::parse("short"), None);
        assert_eq!(SessionToken::parse(&"+".repeat(SessionToken::LEN)), None);
        assert_eq!(first.digest().as_str().len(), 64);
        assert!(!format!("{first:?}").contains(first.as_str()));
    }

    #[test]
    fn client_digests_are_keyed_and_bounded() {
        let digest = ClientDigest::new(&secret("s"), " 203.0.113.4 ").unwrap();
        assert_eq!(digest.as_str().len(), CLIENT_DIGEST_BYTES * 2);
        assert_eq!(
            ClientDigest::new(&secret("s"), "203.0.113.4"),
            Some(digest.clone())
        );
        assert_ne!(ClientDigest::new(&secret("t"), "203.0.113.4"), Some(digest));
        assert_eq!(ClientDigest::new(&secret("s"), "  "), None);
        assert_eq!(ClientDigest::new(&secret("s"), "not-an-ip"), None);
    }

    #[test]
    fn ipv6_clients_share_a_digest_per_64_network() {
        let client = |value| ClientDigest::new(&secret("s"), value).unwrap();
        assert_eq!(
            client("2001:db8:1:2::1"),
            client("2001:db8:1:2:ffff:aaaa:bbbb:cccc")
        );
        assert_ne!(client("2001:db8:1:2::1"), client("2001:db8:1:3::1"));
        assert_eq!(client("::ffff:203.0.113.4"), client("203.0.113.4"));
    }
}
