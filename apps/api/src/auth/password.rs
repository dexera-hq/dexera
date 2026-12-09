//! Account passwords and their Argon2id hashes.
//!
//! Passwords are kept exactly as typed and never logged; only an Argon2id hash with its own
//! random salt is stored, in the PHC string format so its parameters travel with it. The
//! parameters are OWASP's first recommendation for Argon2id (19 MiB, two passes, one lane).
//! Hashing runs synchronously: a Worker isolate runs one at a time, so the memory is reused.

use std::fmt;

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};

use crate::schema::{self, named_schema};

/// Whether accounts may use passwords. Turned off on the Workers free plan, where one hash cost
/// more than its 10 ms of CPU per request (ADR 0012). Workers Paid lifts that reason (ADR 0022);
/// turning them on again waits for the owner's decision and a production reading of a hash under
/// `limits.cpu_ms`. While off, nothing is hashed, stored hashes are kept, and the web application
/// shows no password field (`PASSWORDS_ENABLED` in the contract).
pub const PASSWORDS_ENABLED: bool = false;

/// A password as typed: kept exactly, never trimmed. `Debug` is redacted.
#[derive(Clone, PartialEq, Eq)]
pub struct AccountPassword(String);

impl AccountPassword {
    pub const MIN_CHARS: usize = 8;
    pub const MAX_CHARS: usize = 128;

    pub fn parse(value: &str) -> Option<Self> {
        let chars = value.chars().count();
        ((Self::MIN_CHARS..=Self::MAX_CHARS).contains(&chars)
            && !value.chars().any(char::is_control))
        .then(|| Self(value.to_owned()))
    }
}

impl fmt::Debug for AccountPassword {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("AccountPassword(<redacted>)")
    }
}

named_schema!(
    AccountPassword,
    schema::string()
        .min_length(Some(AccountPassword::MIN_CHARS))
        .max_length(Some(AccountPassword::MAX_CHARS))
        .description(Some("An account password. Never trimmed."))
);

const MEMORY_KIB: u32 = 19 * 1024;
const PASSES: u32 = 2;
const LANES: u32 = 1;
const SALT_BYTES: usize = 16;
const HASH_BYTES: usize = 32;
/// Stored hashes are ours, but their parameters are still bounded before any work is done.
const MAX_MEMORY_KIB: u32 = 64 * 1024;
const MAX_PASSES: u32 = 10;

/// The cost settings of one hash.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Cost {
    memory_kib: u32,
    passes: u32,
    lanes: u32,
}

const CURRENT: Cost = Cost {
    memory_kib: MEMORY_KIB,
    passes: PASSES,
    lanes: LANES,
};

impl Cost {
    fn derive(self, password: &AccountPassword, salt: &[u8], len: usize) -> Option<Vec<u8>> {
        let params = Params::new(self.memory_kib, self.passes, self.lanes, Some(len)).ok()?;
        let mut output = vec![0; len];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.0.as_bytes(), salt, &mut output)
            .ok()?;
        Some(output)
    }
}

/// An Argon2id hash of an account password, as
/// `$argon2id$v=19$m=<KiB>,t=<passes>,p=<lanes>$<salt>$<hash>` (unpadded base64).
#[derive(Clone, PartialEq, Eq)]
pub struct PasswordHash(String);

impl PasswordHash {
    /// Hashes the password under a fresh random salt.
    pub fn new(password: &AccountPassword) -> Result<Self, getrandom::Error> {
        let mut salt = [0_u8; SALT_BYTES];
        getrandom::fill(&mut salt)?;
        let hash = CURRENT
            .derive(password, &salt, HASH_BYTES)
            .expect("the current parameters are valid");
        Ok(Self(format!(
            "$argon2id$v=19$m={},t={},p={}${}${}",
            CURRENT.memory_kib,
            CURRENT.passes,
            CURRENT.lanes,
            STANDARD_NO_PAD.encode(salt),
            STANDARD_NO_PAD.encode(hash)
        )))
    }

    /// Rebuilds a hash read from storage.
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

    /// Whether the password produces this hash, compared in constant time. A malformed hash
    /// matches nothing.
    pub fn matches(&self, password: &AccountPassword) -> bool {
        let Some((cost, salt, expected)) = self.parts() else {
            return false;
        };
        cost.derive(password, &salt, expected.len())
            .is_some_and(|actual| constant_time_eq(&actual, &expected))
    }

    /// Does the work of one check and matches nothing, for a sign in that names no account
    /// with a password, so its timing does not tell that apart from a wrong password.
    pub fn check_nothing(password: &AccountPassword) {
        let _ = CURRENT.derive(password, &[0; SALT_BYTES], HASH_BYTES);
    }

    fn parts(&self) -> Option<(Cost, Vec<u8>, Vec<u8>)> {
        let mut fields = self.0.split('$');
        let ("", "argon2id", "v=19", params, salt, hash, None) = (
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next()?,
            fields.next(),
        ) else {
            return None;
        };
        let mut cost = Cost {
            memory_kib: 0,
            passes: 0,
            lanes: 0,
        };
        for param in params.split(',') {
            let (name, value) = param.split_once('=')?;
            let value: u32 = value.parse().ok()?;
            match name {
                "m" => cost.memory_kib = value,
                "t" => cost.passes = value,
                "p" => cost.lanes = value,
                _ => return None,
            }
        }
        if cost.memory_kib > MAX_MEMORY_KIB || cost.passes > MAX_PASSES || cost.lanes != LANES {
            return None;
        }
        let salt = STANDARD_NO_PAD.decode(salt).ok()?;
        let hash = STANDARD_NO_PAD.decode(hash).ok()?;
        (!hash.is_empty()).then_some((cost, salt, hash))
    }
}

impl fmt::Debug for PasswordHash {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("PasswordHash(<redacted>)")
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0_u8, |difference, (a, b)| difference | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_are_bounded_kept_as_typed_and_redacted() {
        assert!(AccountPassword::parse("seven77").is_none());
        assert!(AccountPassword::parse("eight888").is_some());
        assert!(AccountPassword::parse(&"é".repeat(AccountPassword::MAX_CHARS)).is_some());
        assert!(AccountPassword::parse(&"a".repeat(AccountPassword::MAX_CHARS + 1)).is_none());
        assert!(AccountPassword::parse("line\nbreak here").is_none());
        let password = AccountPassword::parse(" spaced out ").unwrap();
        assert!(!format!("{password:?}").contains("spaced"));
    }

    #[test]
    fn hashes_are_salted_argon2id_and_match_only_their_password() {
        let password = AccountPassword::parse("correct horse").unwrap();
        let hash = PasswordHash::new(&password).unwrap();
        assert!(
            hash.as_str().starts_with("$argon2id$v=19$m=19456,t=2,p=1$"),
            "{}",
            hash.as_str()
        );
        assert!(!format!("{hash:?}").contains(hash.as_str()));
        assert!(hash.matches(&password));
        assert!(!hash.matches(&AccountPassword::parse("correct horse ").unwrap()));
        assert_ne!(PasswordHash::new(&password).unwrap(), hash);
        let stored = PasswordHash::from_stored(hash.as_str().to_owned());
        assert!(stored.matches(&password));
    }

    #[test]
    fn malformed_or_oversized_hashes_match_nothing() {
        let password = AccountPassword::parse("correct horse").unwrap();
        let hash = PasswordHash::new(&password).unwrap();
        let swap = |from: &str, to: &str| PasswordHash(hash.as_str().replacen(from, to, 1));
        for corrupt in [
            swap("argon2id", "argon2i"),
            swap("m=19456", "m=999999"),
            swap("t=2", "t=99"),
            swap("p=1", "p=2"),
            swap("v=19", "v=16"),
            PasswordHash(format!("{}$extra", hash.as_str())),
            PasswordHash(String::new()),
        ] {
            assert!(!corrupt.matches(&password), "{}", corrupt.as_str());
        }
        PasswordHash::check_nothing(&password);
    }
}
