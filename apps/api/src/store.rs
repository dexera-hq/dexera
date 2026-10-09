//! Persistence for email codes, accounts and sessions: the `AuthStore` port, its records and an
//! in-memory adapter for tests. The D1 adapter lives in `worker_entry`.

use std::{error::Error, fmt, sync::Mutex};

use async_trait::async_trait;
use uuid::Uuid;

use crate::{
    auth::credentials::{ClientDigest, CodeDigest, EmailAddress, TokenDigest},
    clock::Timestamp,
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
            #[cfg_attr(
                not(target_arch = "wasm32"),
                allow(dead_code, reason = "used by the D1 adapter")
            )]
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

/// Code requests made by one address or one client since a cutoff.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RequestWindow {
    pub count: u32,
    pub oldest: Option<Timestamp>,
    pub latest: Option<Timestamp>,
}

impl RequestWindow {
    fn from_times(times: impl Iterator<Item = Timestamp> + Clone) -> Self {
        Self {
            count: u32::try_from(times.clone().count()).unwrap_or(u32::MAX),
            oldest: times.clone().min(),
            latest: times.max(),
        }
    }
}

/// Request limits checked atomically with a code insert, so concurrent requests cannot all
/// pass a check made before any of them is stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CodeLimits {
    /// Any code for the address created after this refuses the request (resend cooldown).
    pub cooldown_start: Timestamp,
    /// Codes created at or after this count toward the caps.
    pub window_start: Timestamp,
    pub max_per_email: u32,
    pub max_per_client: u32,
}

/// Recent code requests, used to tell a refused request when to retry.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CodeActivity {
    pub email: RequestWindow,
    /// Empty when the request carried no client value.
    pub client: RequestWindow,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRecord {
    pub id: AccountId,
    pub email: EmailAddress,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSession {
    pub token: TokenDigest,
    pub account: AccountId,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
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
    async fn code_activity(
        &self,
        email: &EmailAddress,
        client: Option<&ClientDigest>,
        since: Timestamp,
    ) -> StoreResult<CodeActivity>;
    /// Stores the code unless `limits` refuse it, in one atomic step. False when refused.
    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<bool>;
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
    /// Returns the account for the address and whether this call created it.
    async fn find_or_create_account(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<(AccountRecord, bool)>;
    async fn insert_session(&self, session: &NewSession) -> StoreResult<()>;
    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>>;
    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()>;
    /// Removes codes created before the cutoff (older than any rate-limit window) and
    /// expired sessions. Run from the scheduled handler.
    async fn delete_stale(
        &self,
        codes_created_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()>;
}

#[derive(Debug, Clone)]
struct MemoryCode {
    code: NewEmailCode,
    attempts: u32,
    consumed: bool,
}

#[derive(Debug, Default)]
struct MemoryState {
    codes: Vec<MemoryCode>,
    accounts: Vec<AccountRecord>,
    sessions: Vec<NewSession>,
    unavailable: bool,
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

    async fn code_activity(
        &self,
        email: &EmailAddress,
        client: Option<&ClientDigest>,
        since: Timestamp,
    ) -> StoreResult<CodeActivity> {
        let state = self.available()?;
        let recent = state
            .codes
            .iter()
            .map(|entry| &entry.code)
            .filter(|code| code.created_at >= since);
        Ok(CodeActivity {
            email: RequestWindow::from_times(
                recent
                    .clone()
                    .filter(|code| &code.email == email)
                    .map(|code| code.created_at),
            ),
            client: RequestWindow::from_times(
                recent
                    .filter(|code| client.is_some() && code.client.as_ref() == client)
                    .map(|code| code.created_at),
            ),
        })
    }

    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<bool> {
        let mut state = self.available()?;
        let recent = || {
            state
                .codes
                .iter()
                .map(|entry| &entry.code)
                .filter(|stored| stored.created_at >= limits.window_start)
        };
        let count = |matches: &dyn Fn(&NewEmailCode) -> bool| {
            u32::try_from(recent().filter(|stored| matches(stored)).count()).unwrap_or(u32::MAX)
        };
        let cooling_down = state.codes.iter().any(|entry| {
            entry.code.email == code.email && entry.code.created_at > limits.cooldown_start
        });
        let email_full = count(&|stored| stored.email == code.email) >= limits.max_per_email;
        let client_full = code.client.as_ref().is_some_and(|client| {
            count(&|stored| stored.client.as_ref() == Some(client)) >= limits.max_per_client
        });
        if cooling_down || email_full || client_full {
            return Ok(false);
        }
        state.codes.push(MemoryCode {
            code: code.clone(),
            attempts: 0,
            consumed: false,
        });
        Ok(true)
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

    async fn find_or_create_account(
        &self,
        email: &EmailAddress,
        _now: Timestamp,
    ) -> StoreResult<(AccountRecord, bool)> {
        let mut state = self.available()?;
        if let Some(account) = state
            .accounts
            .iter()
            .find(|account| &account.email == email)
        {
            return Ok((account.clone(), false));
        }
        let account = AccountRecord {
            id: AccountId::new(),
            email: email.clone(),
        };
        state.accounts.push(account.clone());
        Ok((account, true))
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        self.available()?.sessions.push(session.clone());
        Ok(())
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
            .accounts
            .iter()
            .find(|account| account.id == session.account)
            .map(|account| SessionRecord {
                account: account.clone(),
                expires_at: session.expires_at,
            }))
    }

    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()> {
        self.available()?
            .sessions
            .retain(|session| &session.token != token);
        Ok(())
    }

    async fn delete_stale(
        &self,
        codes_created_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .codes
            .retain(|entry| entry.code.created_at >= codes_created_before);
        state.sessions.retain(|session| session.expires_at > now);
        Ok(())
    }
}
