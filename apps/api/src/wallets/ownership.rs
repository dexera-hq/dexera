//! Proof that a person controls an address: a server-written EIP-4361 message and the signature
//! their wallet makes over it. The message is never parsed back from a request: the API verifies
//! against the text it stored, so nothing a client sends can change what was agreed to. This
//! module can recover the address behind a signature and do nothing else with keys.

use std::fmt;

use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use sha3::{Digest, Keccak256};
use utoipa::openapi::{ObjectBuilder, Type};

use crate::{
    clock::{DAY, Timestamp},
    schema::{self, named_schema},
};

/// An EVM address, kept in lowercase and shown with its EIP-55 checksum. Who holds it is private,
/// so it has no `Display` and its `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct WalletAddress(String);

impl WalletAddress {
    const HEX_CHARS: usize = 40;

    /// An address as wallets write it: lowercase, uppercase, or with a right checksum.
    pub fn parse(value: &str) -> Option<Self> {
        let digits = value.strip_prefix("0x")?;
        if digits.len() != Self::HEX_CHARS || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let address = Self(value.to_ascii_lowercase());
        let upper = digits.bytes().any(|b| b.is_ascii_uppercase());
        let lower = digits.bytes().any(|b| b.is_ascii_lowercase());
        (!(upper && lower) || address.checksummed() == value).then_some(address)
    }

    /// The lowercase form, for storage and for the venue.
    #[cfg_attr(
        not(target_arch = "wasm32"),
        allow(dead_code, reason = "used by the D1 adapter")
    )]
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }

    /// The EIP-55 form.
    pub fn checksummed(&self) -> String {
        let digits = &self.0[2..];
        let hash = hex::encode(Keccak256::digest(digits.as_bytes()));
        let mut shown = String::with_capacity(self.0.len());
        shown.push_str("0x");
        for (digit, weight) in digits.chars().zip(hash.bytes()) {
            shown.push(if weight >= b'8' {
                digit.to_ascii_uppercase()
            } else {
                digit
            });
        }
        shown
    }

    fn of(key: &VerifyingKey) -> Self {
        let point = key.to_sec1_point(false);
        let hash = Keccak256::digest(&point.as_bytes()[1..]);
        Self(format!("0x{}", hex::encode(&hash[12..])))
    }
}

impl fmt::Debug for WalletAddress {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("WalletAddress(<private>)")
    }
}

impl serde::Serialize for WalletAddress {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.checksummed())
    }
}

impl<'de> serde::Deserialize<'de> for WalletAddress {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = <String as serde::Deserialize>::deserialize(deserializer)?;
        Self::parse(&value).ok_or_else(|| serde::de::Error::custom("malformed address"))
    }
}

named_schema!(
    WalletAddress,
    schema::string()
        .pattern(Some("^0x[0-9a-fA-F]{40}$"))
        .description(Some("An EVM address, with its EIP-55 checksum."))
);

/// The chain a wallet is on: a whole number JavaScript can hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(try_from = "u64")]
pub struct ChainId(u64);

impl ChainId {
    const MAX: u64 = (1 << 53) - 1;
}

impl TryFrom<u64> for ChainId {
    type Error = String;

    fn try_from(value: u64) -> Result<Self, Self::Error> {
        if (1..=Self::MAX).contains(&value) {
            Ok(Self(value))
        } else {
            Err(format!("outside 1..={}", Self::MAX))
        }
    }
}

named_schema!(
    ChainId,
    ObjectBuilder::new()
        .schema_type(Type::Integer)
        .minimum(Some(1))
        .maximum(Some(Self::MAX as i64))
);

/// Where people sign in, as wallets check it: the message must name the page asking.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SiteOrigin {
    origin: String,
    domain: String,
}

impl SiteOrigin {
    /// `https://host`, or plain `http` for a loopback address with a port. No path.
    pub fn parse(value: &str, local: bool) -> Option<Self> {
        let domain = match value.strip_prefix("https://") {
            Some(domain) => domain,
            None if local => value.strip_prefix("http://")?,
            None => return None,
        };
        let valid = !domain.is_empty()
            && domain.len() <= 255
            && domain
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':'));
        valid.then(|| Self {
            origin: value.to_owned(),
            domain: domain.to_owned(),
        })
    }
}

/// What the message is about. It is in the signed text, so a signature made for one purpose can
/// never be presented for another.
const PURPOSE: &str = "urn:dexera:link-wallet:read-only";

/// The EIP-4361 text a wallet shows. `account` is the Dexera username it will be linked to, so
/// someone lured into signing for another account can see it.
pub struct OwnershipMessage<'a> {
    pub site: &'a SiteOrigin,
    pub address: &'a WalletAddress,
    pub account: &'a str,
    pub chain_id: ChainId,
    pub nonce: &'a str,
    pub issued_at: Timestamp,
    pub expires_at: Timestamp,
}

impl OwnershipMessage<'_> {
    pub fn text(&self) -> String {
        let SiteOrigin { origin, domain } = self.site;
        let address = self.address.checksummed();
        let (issued, expires) = (iso(self.issued_at), iso(self.expires_at));
        // EIP-4361's layout, where a local page also names its scheme.
        let scheme = if origin.starts_with("http:") {
            "http://"
        } else {
            ""
        };
        format!(
            "{scheme}{domain} wants you to sign in with your Ethereum account:\n{address}\n\n\
             Link this wallet to the Dexera account {account}, to view its portfolio. This moves \
             no funds and grants no permission to trade, transfer or spend. It does not sign you \
             in.\n\n\
             URI: {origin}/dashboard/portfolio\nVersion: 1\nChain ID: {chain_id}\nNonce: {nonce}\n\
             Issued At: {issued}\nExpiration Time: {expires}\nResources:\n- {PURPOSE}",
            account = self.account,
            chain_id = self.chain_id.0,
            nonce = self.nonce,
        )
    }
}

/// RFC 3339 in UTC, from days since 1970 (Howard Hinnant's `civil_from_days`).
fn iso(at: Timestamp) -> String {
    let time = at.unix_ms().rem_euclid(DAY.as_millis() as i64);
    let z = at.day() + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        time / 3_600_000,
        time / 60_000 % 60,
        time / 1_000 % 60,
        time % 1_000
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofError {
    /// Not the 65 bytes an ordinary account signs with: a contract's own signature (EIP-1271 or
    /// EIP-6492), which only a call to its chain could check.
    Contract,
    /// Malformed, or the malleable twin of a valid signature.
    Invalid,
    /// A valid signature by another address.
    Mismatch,
}

/// Whether `address` signed `message` with `personal_sign` (EIP-191). One recovery, about the cost
/// of one signature check.
pub fn verify(address: &WalletAddress, message: &str, signature: &str) -> Result<(), ProofError> {
    let digits = signature.strip_prefix("0x").ok_or(ProofError::Invalid)?;
    if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ProofError::Invalid);
    }
    let bytes: [u8; 65] = match hex::decode(digits) {
        // EIP-2098's 64 byte form is refused with malformed ones: one message, one encoding.
        Ok(bytes) if bytes.len() == 64 => return Err(ProofError::Invalid),
        Ok(bytes) => bytes.try_into().map_err(|_| ProofError::Contract)?,
        Err(_) => return Err(ProofError::Invalid),
    };
    let signature = Signature::try_from(&bytes[..64]).map_err(|_| ProofError::Invalid)?;
    // Both halves of the curve verify; EIP-2 keeps the low one, so each signature has one form.
    if signature.normalize_s() != signature {
        return Err(ProofError::Invalid);
    }
    let recovery = match bytes[64] {
        v @ (0 | 1) => v,
        v @ (27 | 28) => v - 27,
        _ => return Err(ProofError::Invalid),
    };
    let recovery = RecoveryId::from_byte(recovery).ok_or(ProofError::Invalid)?;
    let key = VerifyingKey::recover_from_prehash(&prehash(message), &signature, recovery)
        .map_err(|_| ProofError::Invalid)?;
    if WalletAddress::of(&key) == *address {
        Ok(())
    } else {
        Err(ProofError::Mismatch)
    }
}

/// What `personal_sign` signs (EIP-191). Its prefix is why no signature made for it can be a
/// transaction, or a typed order or approval.
fn prehash(message: &str) -> [u8; 32] {
    let mut hash = Keccak256::new();
    hash.update(b"\x19Ethereum Signed Message:\n");
    hash.update(message.len().to_string().as_bytes());
    hash.update(message.as_bytes());
    hash.finalize().into()
}

/// Wallets for tests, whose keys come from a name and hold nothing.
#[cfg(any(test, not(target_arch = "wasm32")))]
pub mod testing {
    use k256::ecdsa::SigningKey;

    use super::*;

    pub struct TestWallet(SigningKey);

    impl TestWallet {
        pub fn named(name: &str) -> Self {
            Self(SigningKey::from_slice(&Keccak256::digest(name.as_bytes())).expect("a key"))
        }

        pub fn address(&self) -> WalletAddress {
            WalletAddress::of(self.0.verifying_key())
        }

        /// r, s and v, as `personal_sign` answers.
        pub fn sign_bytes(&self, message: &str) -> [u8; 65] {
            let (signature, recovery) = self.0.sign_prehash_recoverable(&prehash(message));
            let mut bytes = [0; 65];
            bytes[..64].copy_from_slice(&signature.to_bytes());
            bytes[64] = recovery.to_byte() + 27;
            bytes
        }

        pub fn sign(&self, message: &str) -> String {
            format!("0x{}", hex::encode(self.sign_bytes(message)))
        }

        /// The other form of the same signature: -s, with the other recovery bit.
        pub fn sign_malleated(&self, message: &str) -> String {
            let mut bytes = self.sign_bytes(message);
            let signature = Signature::from_slice(&bytes[..64]).expect("a signature");
            let (r, s) = signature.split_scalars();
            let twin = Signature::from_scalars(r, -*s).expect("a signature");
            bytes[..64].copy_from_slice(&twin.to_bytes());
            bytes[64] = 55 - bytes[64];
            format!("0x{}", hex::encode(bytes))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{testing::TestWallet, *};

    #[test]
    fn addresses_are_parsed_once_and_shown_with_their_checksum() {
        // The vectors of EIP-55.
        for address in [
            "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
            "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
            "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
            "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
        ] {
            let parsed = WalletAddress::parse(address).unwrap();
            assert_eq!(parsed.checksummed(), address);
            assert_eq!(
                WalletAddress::parse(&address.to_lowercase()).unwrap(),
                parsed
            );
            assert!(!format!("{parsed:?}").contains(&address[2..8]));
        }
        for malformed in [
            "",
            "0x",
            "5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
            "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae",
            "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaedd",
            "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaeg",
            // One letter's case is wrong.
            "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
        ] {
            assert!(WalletAddress::parse(malformed).is_none(), "{malformed}");
        }
    }

    #[test]
    fn times_are_written_in_utc() {
        for (ms, text) in [
            (0, "1970-01-01T00:00:00.000Z"),
            (951_782_400_000, "2000-02-29T00:00:00.000Z"),
            (1_800_000_000_123, "2027-01-15T08:00:00.123Z"),
            (4_107_542_399_999, "2100-02-28T23:59:59.999Z"),
        ] {
            assert_eq!(iso(Timestamp::from_unix_ms(ms)), text);
        }
    }

    #[test]
    fn origins_are_https_unless_local() {
        assert!(SiteOrigin::parse("https://usedexera.com", false).is_some());
        assert!(SiteOrigin::parse("http://127.0.0.1:3000", true).is_some());
        assert!(SiteOrigin::parse("http://usedexera.com", false).is_none());
        for bad in ["", "https://", "https://a/b", "https://a\nb", "ftp://a"] {
            assert!(SiteOrigin::parse(bad, true).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn only_the_addresss_own_canonical_signature_proves_it() {
        let wallet = TestWallet::named("ada");
        let address = wallet.address();
        let message = "an ownership message, é";
        let signature = wallet.sign(message);
        assert_eq!(verify(&address, message, &signature), Ok(()));
        // Ledger and some libraries answer 0 or 1.
        let mut bytes = wallet.sign_bytes(message);
        bytes[64] -= 27;
        assert_eq!(
            verify(&address, message, &format!("0x{}", hex::encode(bytes))),
            Ok(())
        );
        assert_eq!(
            verify(&address, "another message", &signature),
            Err(ProofError::Mismatch)
        );
        assert_eq!(
            verify(&address, message, &TestWallet::named("bob").sign(message)),
            Err(ProofError::Mismatch)
        );
        assert_eq!(
            verify(&address, message, &wallet.sign_malleated(message)),
            Err(ProofError::Invalid)
        );
        for v in [2, 26, 29, 255] {
            let mut bytes = wallet.sign_bytes(message);
            bytes[64] = v;
            assert_eq!(
                verify(&address, message, &format!("0x{}", hex::encode(bytes))),
                Err(ProofError::Invalid)
            );
        }
        for bad in [
            "",
            "0x1",
            "0xzz",
            &signature[2..],
            &signature[..130],
            &format!("0x{}", "0".repeat(130)),
            &format!("0x{}1b", "f".repeat(128)),
        ] {
            assert_eq!(
                verify(&address, message, bad),
                Err(ProofError::Invalid),
                "{bad}"
            );
        }
        for contract in [
            "0x".to_owned(),
            format!("{signature}00"),
            format!("0x{}", "ab".repeat(320)),
        ] {
            assert_eq!(
                verify(&address, message, &contract),
                Err(ProofError::Contract)
            );
        }
    }
}
