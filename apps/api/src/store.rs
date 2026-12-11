//! Persistence for email codes, accounts, password sign-in attempts and sessions: the
//! `AuthStore` port, its records and an in-memory adapter for tests. The D1 adapter lives in
//! `worker_entry`. Record ids, including chat rooms', alerts' and profile pictures', are defined
//! here.

use std::{error::Error, fmt, sync::Mutex};

use async_trait::async_trait;
use uuid::Uuid;

use crate::{
    auth::{
        credentials::{AttemptKey, ClientDigest, CodeDigest, EmailAddress, TokenDigest, Username},
        password::PasswordHash,
    },
    clock::Timestamp,
    limits::{Admission, Full, Window},
    moderation::PlatformRole,
    schema::named_schema,
};

macro_rules! record_id {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub struct $name(Uuid);

        impl $name {
            pub fn new() -> Self {
                Self(Uuid::new_v4())
            }

            /// Rebuilds an id read from storage; storage only holds ids this type wrote.
            #[allow(dead_code, reason = "used by the D1 adapter, for most ids")]
            pub(crate) fn from_stored(value: &str) -> StoreResult<Self> {
                Uuid::parse_str(value).map(Self).map_err(|_| StoreError)
            }
        }

        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.hyphenated().fmt(formatter)
            }
        }
    };
}

record_id!(
    /// Identifies one issued email code. It also keys the code digest and the delivery.
    CodeId
);
record_id!(AccountId);
record_id!(
    /// Identifies a chat room. Clients name rooms by it in paths.
    RoomId
);
record_id!(
    /// Identifies an alert. Clients name alerts by it in paths.
    AlertId
);
record_id!(
    /// Identifies one uploaded profile picture, which is stored under it. A new upload gets a
    /// new id, so a picture's address never changes what it shows.
    AvatarId
);

record_id!(
    /// Identifies a wallet linked to an account. Paths name wallets by it, never by address.
    WalletId
);
record_id!(
    /// Identifies a message a wallet is asked to sign.
    ChallengeId
);

/// Ids clients see and send back: serialized as hyphenated text and parsed from paths.
macro_rules! public_id {
    ($($name:ident),*) => {$(
        impl $name {
            /// An id from a request path; any malformed value names nothing.
            pub fn parse(value: &str) -> Option<Self> {
                Uuid::try_parse(value)
                    .ok()
                    .filter(|id| id.hyphenated().to_string() == value)
                    .map(Self)
            }
        }

        impl serde::Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.collect_str(self)
            }
        }

        /// Ids in request bodies take the same form as in paths; anything else is malformed.
        impl<'de> serde::Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let value = <String as serde::Deserialize>::deserialize(deserializer)?;
                Self::parse(&value).ok_or_else(|| serde::de::Error::custom("malformed id"))
            }
        }
    )*};
}

public_id!(AccountId, RoomId, AvatarId, AlertId, WalletId, ChallengeId);

/// Ids of records the chat simulation makes, the same on every run.
macro_rules! derived_id {
    ($($name:ident),*) => {$(
        impl $name {
            /// A stable id named by `name`: a version 8 UUID from its SHA-256.
            pub(crate) fn derived(name: &str) -> Self {
                use sha2::Digest;
                let digest = sha2::Sha256::digest(name.as_bytes());
                let mut bytes = [0; 16];
                bytes.copy_from_slice(&digest[..16]);
                Self(uuid::Builder::from_custom_bytes(bytes).into_uuid())
            }
        }
    )*};
}

derived_id!(AccountId, RoomId);

/// Numbers that storage counts up and clients see as integers: serialized as one, and refused
/// below `$min` wherever they are read, from a body, a query or a path.
macro_rules! serial {
    ($(#[$meta:meta])* $name:ident, $min:literal, $description:literal) => {
        $(#[$meta])*
        #[derive(
            Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize,
            serde::Deserialize,
        )]
        #[serde(try_from = "i64", into = "i64")]
        pub struct $name(i64);

        impl $name {
            pub const MIN: i64 = $min;
            /// As far as a number can be bound and read exactly: 2^53 - 1.
            pub const MAX: Self = Self((1 << 53) - 1);
            /// The first value storage gives out.
            pub const FIRST: Self = Self($min);

            /// The value storage gives out after this one.
            pub const fn next(self) -> Self {
                Self(self.0.saturating_add(1))
            }

            pub const fn new(value: i64) -> Option<Self> {
                if value >= Self::MIN && value <= Self::MAX.0 { Some(Self(value)) } else { None }
            }

            /// A value from a request path: digits only, at least `MIN`. Anything else names
            /// nothing.
            pub fn parse(value: &str) -> Option<Self> {
                if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
                    return None;
                }
                value.parse().ok().and_then(Self::new)
            }

            /// Rebuilds a value read from storage, which only holds values this type allowed.
            #[cfg_attr(
                not(target_arch = "wasm32"),
                allow(dead_code, reason = "used by the D1 adapter")
            )]
            pub(crate) fn from_stored(value: i64) -> StoreResult<Self> {
                Self::new(value).ok_or(StoreError)
            }

            pub const fn get(self) -> i64 {
                self.0
            }
        }

        impl TryFrom<i64> for $name {
            type Error = String;

            fn try_from(value: i64) -> Result<Self, Self::Error> {
                Self::new(value).ok_or_else(|| format!("outside {}..={}", Self::MIN, Self::MAX))
            }
        }

        impl From<$name> for i64 {
            fn from(value: $name) -> Self {
                value.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.fmt(formatter)
            }
        }

        named_schema!(
            $name,
            utoipa::openapi::ObjectBuilder::new()
                .schema_type(utoipa::openapi::Type::Integer)
                .format(Some(utoipa::openapi::SchemaFormat::KnownFormat(
                    utoipa::openapi::KnownFormat::Int64
                )))
                .minimum(Some($min))
                .description(Some($description))
        );
    };
}

serial!(
    /// Identifies a chat message, in the order messages are posted.
    MessageId,
    1,
    "Increases with each message posted, in any room."
);
serial!(
    /// Identifies a notification, in the order notifications are made.
    NotificationId,
    1,
    "Increases with every notification of any kind; a tab's alert check resumes after one."
);
serial!(
    /// Identifies a report, in the order things were first reported.
    ReportId,
    1,
    "Increases with each thing reported."
);
serial!(
    /// Identifies an entry of the audit log, in the order things were done.
    AuditId,
    1,
    "Increases with everything the log records."
);
serial!(
    /// A count of the changes to what it versions: a room's messages, or an alert. Writes can
    /// require the one they were computed from, and streams resume after one.
    Revision,
    0,
    "Increases with every change; 0 before the first."
);

serial!(
    /// Where an account's alerts and notifications are: it moves on with every change to its
    /// alerts and every notification it gets, and never back.
    AlertVersion,
    0,
    "Increases with every change to an account's alerts and notifications."
);
serial!(
    /// Where the stored market catalog is: it moves on with every change to it.
    CatalogVersion,
    0,
    "Increases with every change to the stored market catalog."
);

impl AccountId {
    /// The first 12 hexadecimal digits (48 bits) of the id, uppercased: a stable tag for names
    /// that practically never repeats between accounts.
    pub fn tag(&self) -> String {
        self.0.simple().to_string()[..12].to_ascii_uppercase()
    }
}

/// What a password sign in names: an email address, or else a username.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Login {
    Email(EmailAddress),
    Username(Username),
}

impl Login {
    /// Anything with an `@` is read as an address.
    pub fn parse(value: &str) -> Option<Self> {
        if value.contains('@') {
            EmailAddress::parse(value).map(Self::Email)
        } else {
            Username::parse(value).map(Self::Username)
        }
    }

    /// The lowercased form attempts are counted by.
    pub fn key(&self) -> String {
        match self {
            Self::Email(email) => email.as_str().to_owned(),
            Self::Username(name) => name.key(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewEmailCode {
    pub id: CodeId,
    pub email: EmailAddress,
    pub digest: CodeDigest,
    pub client: Option<ClientDigest>,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

/// The newest unused, unexpired code for an address.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveCode {
    pub id: CodeId,
    pub digest: CodeDigest,
}

/// The limits one code request meets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CodeLimits {
    /// Between two codes for one address.
    pub cooldown: Window,
    pub email: Window,
    /// When the request carried a client value.
    pub client: Window,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRecord {
    pub id: AccountId,
    pub email: EmailAddress,
    /// Absent only for accounts made before sign up asked for one.
    pub username: Option<Username>,
    pub avatar: Option<AvatarId>,
    /// As the session was read. What it allows is decided again where it is used.
    pub role: PlatformRole,
}

/// An account as sign up creates it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewAccount {
    pub id: AccountId,
    pub email: EmailAddress,
    pub username: Username,
    /// Absent while passwords are off.
    pub password: Option<PasswordHash>,
    pub created_at: Timestamp,
}

/// What happened to a sign up, decided by the store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Registered {
    Created(AccountRecord),
    /// An account made before usernames existed now has the username, and the password if one
    /// was given.
    Completed(AccountRecord),
    /// The address already belongs to an account with a username.
    EmailTaken,
    UsernameTaken,
    /// Another request spent the code first.
    CodeUsed,
    /// Too many accounts were created from the network the code was asked from.
    Refused(Full),
}

/// One attempt at something limited, such as a password sign in or a username change, checked
/// atomically with its insert: per key, and per client when the request carried one.
#[derive(Debug, Clone, Copy)]
pub struct Attempt<'a> {
    pub key: (&'a AttemptKey, Window),
    /// Counted across keys, up to its own limit.
    pub client: Option<(&'a ClientDigest, Window)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSession {
    pub token: TokenDigest,
    pub account: AccountId,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

/// Who asks for a password change: a signed-in session, or an emailed code alone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChangeAuthority {
    /// Signed in. The session must still be live. The code is set when an emailed code
    /// proved the change in place of the current password.
    Session {
        session: TokenDigest,
        code: Option<CodeId>,
    },
    /// A forgotten password, reset while signed out. Only the code proves it.
    Code(CodeId),
}

impl ChangeAuthority {
    pub fn session(&self) -> Option<&TokenDigest> {
        match self {
            Self::Session { session, .. } => Some(session),
            Self::Code(_) => None,
        }
    }

    /// The code to spend with the change, if one proved it.
    pub fn code(&self) -> Option<CodeId> {
        match self {
            Self::Session { code, .. } => *code,
            Self::Code(code) => Some(*code),
        }
    }
}

/// A proven password change and the session that replaces every earlier one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordChange {
    pub authority: ChangeAuthority,
    /// The hash the proof was checked against; none when the account had no password.
    pub expected: Option<PasswordHash>,
    pub hash: PasswordHash,
    /// Its `created_at` is the time of the change.
    pub replacement: NewSession,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRecord {
    pub account: AccountRecord,
    pub expires_at: Timestamp,
}

/// Storage failures are opaque to callers; adapters log their own safe context.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoreError;

impl fmt::Display for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("storage operation failed")
    }
}

impl Error for StoreError {}

pub type StoreResult<T> = Result<T, StoreError>;

/// Persistence for email codes, accounts and sessions. D1 in Workers, memory in tests.
#[async_trait]
pub trait AuthStore: Send + Sync {
    async fn ping(&self) -> StoreResult<()>;
    /// Stores the code unless one of `limits` refuses it, in one atomic step.
    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<Admission>;
    /// Makes the code unusable while keeping it, so it still counts toward the limits and
    /// still supersedes older codes.
    async fn revoke_code(&self, id: CodeId, now: Timestamp) -> StoreResult<()>;
    /// The newest code for the address if it is unused and unexpired. Requesting a new
    /// code or using one invalidates every older code.
    async fn latest_active_code(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<Option<ActiveCode>>;
    /// Atomically counts one verification attempt. False once `max_attempts` were used.
    async fn reserve_attempt(&self, id: CodeId, max_attempts: u32) -> StoreResult<bool>;
    /// Atomically marks the code used. False if another request consumed it first.
    async fn consume_code(&self, id: CodeId, now: Timestamp) -> StoreResult<bool>;
    async fn account_by_email(&self, email: &EmailAddress) -> StoreResult<Option<AccountRecord>>;
    /// Whether an account has a username with this key (`Username::key`).
    async fn username_taken(&self, key: &str) -> StoreResult<bool>;
    /// Creates the account, or gives a username and password to an account made before
    /// usernames existed, and spends the code that proved the address, in one atomic step:
    /// nothing is stored if the code was spent, and the code stays unspent if nothing is.
    /// Addresses and username keys stay unique.
    async fn register_account(
        &self,
        account: &NewAccount,
        code: CodeId,
        window: Window,
    ) -> StoreResult<Registered>;
    /// The account a password sign in names, with its password hash if it has one.
    async fn password_account(
        &self,
        login: &Login,
    ) -> StoreResult<Option<(AccountRecord, Option<PasswordHash>)>>;
    /// Atomically counts the attempt, unless one of its limits refuses it.
    async fn admit_attempt(&self, attempt: &Attempt<'_>) -> StoreResult<Admission>;
    /// Points the account at a new picture, or none, and returns the one it replaced.
    async fn set_avatar(
        &self,
        account: AccountId,
        avatar: Option<AvatarId>,
    ) -> StoreResult<Option<AvatarId>>;
    /// Whether an account currently shows this picture.
    async fn avatar_in_use(&self, avatar: AvatarId) -> StoreResult<bool>;
    async fn insert_session(&self, session: &NewSession) -> StoreResult<()>;
    /// Starts a session only while `hash` is still the account's password hash, so a password
    /// changed meanwhile signs nobody in. False when it is not.
    async fn insert_password_session(
        &self,
        session: &NewSession,
        hash: &PasswordHash,
    ) -> StoreResult<bool>;
    /// Stores the new hash, spends the code, ends every session of the account and starts the
    /// replacement, in one step: nothing changes unless the session is live, the hash is the
    /// expected one and the code is unspent.
    async fn change_password(&self, change: &PasswordChange) -> StoreResult<bool>;
    /// Renames the account in one step, while `session` is its live session and no other
    /// account has the name. False otherwise.
    async fn change_username(
        &self,
        account: AccountId,
        session: &TokenDigest,
        username: &Username,
        now: Timestamp,
    ) -> StoreResult<bool>;
    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>>;
    /// Whether the session is still live, for streams that checked whose it is when they opened.
    async fn session_active(&self, token: &TokenDigest, now: Timestamp) -> StoreResult<bool> {
        Ok(self.session(token, now).await?.is_some())
    }
    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()>;
    /// Removes codes and password attempts created before the cutoff (older than any
    /// rate-limit window) and expired sessions. Run from the scheduled handler.
    async fn delete_stale(&self, created_before: Timestamp, now: Timestamp) -> StoreResult<()>;
}

#[derive(Debug, Clone)]
struct MemoryCode {
    code: NewEmailCode,
    attempts: u32,
    consumed: bool,
}

#[derive(Debug, Clone)]
struct MemoryAccount {
    record: AccountRecord,
    created_at: Timestamp,
    password: Option<PasswordHash>,
}

#[derive(Debug, Clone)]
struct MemoryAttempt {
    key: AttemptKey,
    client: Option<ClientDigest>,
    created_at: Timestamp,
}

#[derive(Debug, Default)]
struct MemoryState {
    codes: Vec<MemoryCode>,
    accounts: Vec<MemoryAccount>,
    attempts: Vec<MemoryAttempt>,
    sessions: Vec<NewSession>,
    unavailable: bool,
}

impl MemoryState {
    fn account_where(&self, matches: impl Fn(&AccountRecord) -> bool) -> Option<&MemoryAccount> {
        self.accounts
            .iter()
            .find(|account| matches(&account.record))
    }

    fn is_live(&self, account: AccountId, token: &TokenDigest, now: Timestamp) -> bool {
        self.sessions.iter().any(|session| {
            session.account == account && &session.token == token && session.expires_at > now
        })
    }

    fn username_taken(&self, key: &str) -> bool {
        self.account_where(|account| {
            account
                .username
                .as_ref()
                .is_some_and(|name| name.key() == key)
        })
        .is_some()
    }
}

/// In-process store with the same semantics as the D1 adapter, for tests.
#[derive(Debug, Default)]
pub struct MemoryStore(Mutex<MemoryState>);

impl MemoryStore {
    /// Makes every subsequent operation fail, to exercise storage outages.
    pub fn set_unavailable(&self, unavailable: bool) {
        self.lock().unavailable = unavailable;
    }

    pub fn code_count(&self) -> usize {
        self.lock().codes.len()
    }

    pub fn session_count(&self) -> usize {
        self.lock().sessions.len()
    }

    pub fn password_attempt_count(&self) -> usize {
        self.lock().attempts.len()
    }

    /// An account as email code sign in made them before usernames existed.
    pub fn insert_account_without_username(&self, email: &EmailAddress) -> AccountId {
        let id = AccountId::new();
        self.lock().accounts.push(MemoryAccount {
            record: AccountRecord {
                id,
                email: email.clone(),
                username: None,
                avatar: None,
                role: PlatformRole::Member,
            },
            password: None,
            created_at: Timestamp::from_unix_ms(0),
        });
        id
    }

    /// Adds an account with a username and no password, as the chat simulation seeds people,
    /// unless its id, address or username is taken. True when it exists afterwards with this id.
    pub fn insert_simulated_account(
        &self,
        id: AccountId,
        email: &EmailAddress,
        username: &Username,
    ) -> bool {
        let mut state = self.lock();
        if state.account_where(|account| account.id == id).is_some() {
            return true;
        }
        if state.username_taken(&username.key())
            || state
                .account_where(|account| account.email == *email)
                .is_some()
        {
            return false;
        }
        state.accounts.push(MemoryAccount {
            record: AccountRecord {
                id,
                email: email.clone(),
                username: Some(username.clone()),
                avatar: None,
                role: PlatformRole::Member,
            },
            password: None,
            created_at: Timestamp::from_unix_ms(0),
        });
        true
    }

    /// Gives the account a platform role, as the operator command does.
    pub fn set_role(&self, id: AccountId, role: PlatformRole) {
        if let Some(account) = self
            .lock()
            .accounts
            .iter_mut()
            .find(|account| account.record.id == id)
        {
            account.record.role = role;
        }
    }

    /// Everyone with a platform role.
    pub(crate) fn staff(&self) -> Vec<AccountRecord> {
        self.lock()
            .accounts
            .iter()
            .filter(|account| account.record.role != PlatformRole::Member)
            .map(|account| account.record.clone())
            .collect()
    }

    /// The account as other stores see it, like a join on the accounts table.
    pub fn account(&self, id: AccountId) -> Option<AccountRecord> {
        self.lock()
            .account_where(|account| account.id == id)
            .map(|account| account.record.clone())
    }

    /// The account whose username has this key (`Username::key`), as chat looks up who a message
    /// mentions.
    pub fn account_named(&self, key: &str) -> Option<AccountRecord> {
        self.lock()
            .account_where(|account| {
                account
                    .username
                    .as_ref()
                    .is_some_and(|name| name.key() == key)
            })
            .map(|account| account.record.clone())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, MemoryState> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn available(&self) -> StoreResult<std::sync::MutexGuard<'_, MemoryState>> {
        let state = self.lock();
        if state.unavailable {
            Err(StoreError)
        } else {
            Ok(state)
        }
    }
}

#[async_trait]
impl AuthStore for MemoryStore {
    async fn ping(&self) -> StoreResult<()> {
        self.available().map(drop)
    }

    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<Admission> {
        let mut state = self.available()?;
        let sent = |window: &Window, matches: &dyn Fn(&NewEmailCode) -> bool| {
            let sent = state.codes.iter().map(|entry| &entry.code);
            window.of(sent
                .filter(|stored| matches(stored))
                .map(|stored| stored.created_at))
        };
        let refused = Full::longest([
            sent(&limits.cooldown, &|stored| stored.email == code.email),
            sent(&limits.email, &|stored| stored.email == code.email),
            sent(&limits.client, &|stored| {
                code.client.is_some() && stored.client == code.client
            }),
        ]);
        if let Some(full) = refused {
            return Ok(Admission::Refused(full));
        }
        state.codes.push(MemoryCode {
            code: code.clone(),
            attempts: 0,
            consumed: false,
        });
        Ok(Admission::Admitted(()))
    }

    async fn revoke_code(&self, id: CodeId, _now: Timestamp) -> StoreResult<()> {
        let mut state = self.available()?;
        if let Some(entry) = state.codes.iter_mut().find(|entry| entry.code.id == id) {
            entry.consumed = true;
        }
        Ok(())
    }

    async fn latest_active_code(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<Option<ActiveCode>> {
        let state = self.available()?;
        // Later insertions win ties, matching the D1 adapter's rowid ordering.
        Ok(state
            .codes
            .iter()
            .enumerate()
            .filter(|(_, entry)| &entry.code.email == email)
            .max_by_key(|(index, entry)| (entry.code.created_at, *index))
            .map(|(_, entry)| entry)
            .filter(|entry| !entry.consumed && entry.code.expires_at > now)
            .map(|entry| ActiveCode {
                id: entry.code.id,
                digest: entry.code.digest.clone(),
            }))
    }

    async fn reserve_attempt(&self, id: CodeId, max_attempts: u32) -> StoreResult<bool> {
        let mut state = self.available()?;
        let entry = state.codes.iter_mut().find(|entry| entry.code.id == id);
        Ok(match entry {
            Some(entry) if entry.attempts < max_attempts => {
                entry.attempts += 1;
                true
            }
            _ => false,
        })
    }

    async fn consume_code(&self, id: CodeId, _now: Timestamp) -> StoreResult<bool> {
        let mut state = self.available()?;
        let entry = state
            .codes
            .iter_mut()
            .find(|entry| entry.code.id == id && !entry.consumed);
        Ok(entry.map(|entry| entry.consumed = true).is_some())
    }

    async fn account_by_email(&self, email: &EmailAddress) -> StoreResult<Option<AccountRecord>> {
        Ok(self
            .available()?
            .account_where(|account| &account.email == email)
            .map(|account| account.record.clone()))
    }

    async fn username_taken(&self, key: &str) -> StoreResult<bool> {
        Ok(self.available()?.username_taken(key))
    }

    async fn register_account(
        &self,
        account: &NewAccount,
        code: CodeId,
        window: Window,
    ) -> StoreResult<Registered> {
        let mut state = self.available()?;
        let Some(code) = state
            .codes
            .iter()
            .position(|entry| entry.code.id == code && !entry.consumed)
        else {
            return Ok(Registered::CodeUsed);
        };
        let existing = state
            .accounts
            .iter()
            .position(|stored| stored.record.email == account.email);
        if existing.is_some_and(|index| state.accounts[index].record.username.is_some()) {
            return Ok(Registered::EmailTaken);
        }
        if state.username_taken(&account.username.key()) {
            return Ok(Registered::UsernameTaken);
        }
        let client = state.codes[code].code.client.clone();
        let created = state.accounts.iter().filter(|account| {
            client.is_some()
                && state.codes.iter().any(|sent| {
                    sent.consumed
                        && sent.code.client == client
                        && sent.code.email == account.record.email
                        && sent.code.created_at >= window.since()
                })
        });
        if let Some(full) = window.of(created.map(|account| account.created_at)) {
            return Ok(Registered::Refused(full));
        }
        state.codes[code].consumed = true;
        if let Some(index) = existing {
            let stored = &mut state.accounts[index];
            stored.record.username = Some(account.username.clone());
            if account.password.is_some() {
                stored.password = account.password.clone();
            }
            return Ok(Registered::Completed(stored.record.clone()));
        }
        let record = AccountRecord {
            id: account.id,
            email: account.email.clone(),
            username: Some(account.username.clone()),
            avatar: None,
            role: PlatformRole::Member,
        };
        state.accounts.push(MemoryAccount {
            record: record.clone(),
            password: account.password.clone(),
            created_at: account.created_at,
        });
        Ok(Registered::Created(record))
    }

    async fn password_account(
        &self,
        login: &Login,
    ) -> StoreResult<Option<(AccountRecord, Option<PasswordHash>)>> {
        let state = self.available()?;
        let key = login.key();
        Ok(state
            .account_where(|account| match login {
                Login::Email(email) => &account.email == email,
                Login::Username(_) => account
                    .username
                    .as_ref()
                    .is_some_and(|name| name.key() == key),
            })
            .map(|account| (account.record.clone(), account.password.clone())))
    }

    async fn admit_attempt(&self, attempt: &Attempt<'_>) -> StoreResult<Admission> {
        let mut state = self.available()?;
        let made = |window: &Window, matches: &dyn Fn(&MemoryAttempt) -> bool| {
            window.of(state
                .attempts
                .iter()
                .filter(|stored| matches(stored))
                .map(|stored| stored.created_at))
        };
        let (key, window) = attempt.key;
        let refused = Full::longest([
            made(&window, &|stored| &stored.key == key),
            attempt.client.and_then(|(client, window)| {
                made(&window, &|stored| stored.client.as_ref() == Some(client))
            }),
        ]);
        if let Some(full) = refused {
            return Ok(Admission::Refused(full));
        }
        state.attempts.push(MemoryAttempt {
            key: key.clone(),
            client: attempt.client.map(|(client, _)| client.clone()),
            created_at: window.now,
        });
        Ok(Admission::Admitted(()))
    }

    async fn set_avatar(
        &self,
        account: AccountId,
        avatar: Option<AvatarId>,
    ) -> StoreResult<Option<AvatarId>> {
        let mut state = self.available()?;
        let stored = state
            .accounts
            .iter_mut()
            .find(|stored| stored.record.id == account)
            .ok_or(StoreError)?;
        Ok(std::mem::replace(&mut stored.record.avatar, avatar))
    }

    async fn avatar_in_use(&self, avatar: AvatarId) -> StoreResult<bool> {
        Ok(self
            .available()?
            .account_where(|account| account.avatar == Some(avatar))
            .is_some())
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        self.available()?.sessions.push(session.clone());
        Ok(())
    }

    async fn insert_password_session(
        &self,
        session: &NewSession,
        hash: &PasswordHash,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let current = state.accounts.iter().any(|stored| {
            stored.record.id == session.account && stored.password.as_ref() == Some(hash)
        });
        if current {
            state.sessions.push(session.clone());
        }
        Ok(current)
    }

    async fn change_password(&self, change: &PasswordChange) -> StoreResult<bool> {
        let mut state = self.available()?;
        let replacement = &change.replacement;
        let account = replacement.account;
        if let Some(session) = change.authority.session()
            && !state.is_live(account, session, replacement.created_at)
        {
            return Ok(false);
        }
        let code = match change.authority.code() {
            Some(id) => {
                let Some(found) = state
                    .codes
                    .iter()
                    .position(|entry| entry.code.id == id && !entry.consumed)
                else {
                    return Ok(false);
                };
                Some(found)
            }
            None => None,
        };
        let Some(stored) = state
            .accounts
            .iter_mut()
            .find(|stored| stored.record.id == account && stored.password == change.expected)
        else {
            return Ok(false);
        };
        stored.password = Some(change.hash.clone());
        if let Some(code) = code {
            state.codes[code].consumed = true;
        }
        state.sessions.retain(|session| session.account != account);
        state.sessions.push(replacement.clone());
        Ok(true)
    }

    async fn change_username(
        &self,
        account: AccountId,
        session: &TokenDigest,
        username: &Username,
        now: Timestamp,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let taken = state
            .account_where(|stored| {
                stored.id != account
                    && stored
                        .username
                        .as_ref()
                        .is_some_and(|name| name.key() == username.key())
            })
            .is_some();
        if taken || !state.is_live(account, session, now) {
            return Ok(false);
        }
        let stored = state
            .accounts
            .iter_mut()
            .find(|stored| stored.record.id == account)
            .ok_or(StoreError)?;
        stored.record.username = Some(username.clone());
        Ok(true)
    }

    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>> {
        let state = self.available()?;
        let Some(session) = state
            .sessions
            .iter()
            .find(|session| &session.token == token && session.expires_at > now)
        else {
            return Ok(None);
        };
        Ok(state
            .account_where(|account| account.id == session.account)
            .map(|account| SessionRecord {
                account: account.record.clone(),
                expires_at: session.expires_at,
            }))
    }

    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()> {
        self.available()?
            .sessions
            .retain(|session| &session.token != token);
        Ok(())
    }

    async fn delete_stale(&self, created_before: Timestamp, now: Timestamp) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .codes
            .retain(|entry| entry.code.created_at >= created_before);
        state
            .attempts
            .retain(|attempt| attempt.created_at >= created_before);
        state.sessions.retain(|session| session.expires_at > now);
        Ok(())
    }
}
