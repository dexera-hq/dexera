use std::{error::Error, fmt, sync::Mutex};

use async_trait::async_trait;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewEmailCode {
    pub id: String,
    pub email: String,
    pub code_digest: String,
    pub client_digest: Option<String>,
    pub created_at_ms: i64,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredCode {
    pub id: String,
    pub code_digest: String,
}

/// Recent code requests used for rate limits.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CodeActivity {
    pub email_count: u32,
    pub client_count: u32,
    pub oldest_email_created_at_ms: Option<i64>,
    pub oldest_client_created_at_ms: Option<i64>,
    pub latest_email_created_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSession {
    pub token_digest: String,
    pub account_id: String,
    pub created_at_ms: i64,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRecord {
    pub account: Account,
    pub expires_at_ms: i64,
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
        email: &str,
        client_digest: Option<&str>,
        since_ms: i64,
    ) -> StoreResult<CodeActivity>;
    async fn insert_code(&self, code: &NewEmailCode) -> StoreResult<()>;
    async fn delete_code(&self, id: &str) -> StoreResult<()>;
    /// The newest code for the address if it is unused and unexpired. Requesting a new
    /// code or using one invalidates every older code.
    async fn latest_active_code(&self, email: &str, now_ms: i64)
    -> StoreResult<Option<StoredCode>>;
    /// Atomically counts one verification attempt. False once `max_attempts` were used.
    async fn reserve_attempt(&self, id: &str, max_attempts: u32) -> StoreResult<bool>;
    /// Atomically marks the code used. False if another request consumed it first.
    async fn consume_code(&self, id: &str, now_ms: i64) -> StoreResult<bool>;
    /// Returns the account for the address and whether this call created it.
    async fn find_or_create_account(
        &self,
        email: &str,
        new_id: &str,
        now_ms: i64,
    ) -> StoreResult<(Account, bool)>;
    async fn insert_session(&self, session: &NewSession) -> StoreResult<()>;
    async fn session(&self, token_digest: &str, now_ms: i64) -> StoreResult<Option<SessionRecord>>;
    async fn delete_session(&self, token_digest: &str) -> StoreResult<()>;
    /// Removes codes created before the cutoff (older than any rate-limit window) and
    /// expired sessions. Run from the scheduled handler.
    async fn delete_stale(&self, codes_created_before_ms: i64, now_ms: i64) -> StoreResult<()>;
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
    accounts: Vec<Account>,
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
        email: &str,
        client_digest: Option<&str>,
        since_ms: i64,
    ) -> StoreResult<CodeActivity> {
        let state = self.available()?;
        let recent = || {
            state
                .codes
                .iter()
                .map(|entry| &entry.code)
                .filter(move |code| code.created_at_ms >= since_ms)
        };
        let by_email: Vec<i64> = recent()
            .filter(|code| code.email == email)
            .map(|code| code.created_at_ms)
            .collect();
        let by_client: Vec<i64> = match client_digest {
            Some(client) => recent()
                .filter(|code| code.client_digest.as_deref() == Some(client))
                .map(|code| code.created_at_ms)
                .collect(),
            None => Vec::new(),
        };
        Ok(CodeActivity {
            email_count: u32::try_from(by_email.len()).unwrap_or(u32::MAX),
            client_count: u32::try_from(by_client.len()).unwrap_or(u32::MAX),
            oldest_email_created_at_ms: by_email.iter().copied().min(),
            oldest_client_created_at_ms: by_client.iter().copied().min(),
            latest_email_created_at_ms: by_email.iter().copied().max(),
        })
    }

    async fn insert_code(&self, code: &NewEmailCode) -> StoreResult<()> {
        self.available()?.codes.push(MemoryCode {
            code: code.clone(),
            attempts: 0,
            consumed: false,
        });
        Ok(())
    }

    async fn delete_code(&self, id: &str) -> StoreResult<()> {
        self.available()?.codes.retain(|entry| entry.code.id != id);
        Ok(())
    }

    async fn latest_active_code(
        &self,
        email: &str,
        now_ms: i64,
    ) -> StoreResult<Option<StoredCode>> {
        let state = self.available()?;
        // Later insertions win ties, matching the D1 adapter's rowid ordering.
        Ok(state
            .codes
            .iter()
            .enumerate()
            .filter(|(_, entry)| entry.code.email == email)
            .max_by_key(|(index, entry)| (entry.code.created_at_ms, *index))
            .map(|(_, entry)| entry)
            .filter(|entry| !entry.consumed && entry.code.expires_at_ms > now_ms)
            .map(|entry| StoredCode {
                id: entry.code.id.clone(),
                code_digest: entry.code.code_digest.clone(),
            }))
    }

    async fn reserve_attempt(&self, id: &str, max_attempts: u32) -> StoreResult<bool> {
        let mut state = self.available()?;
        Ok(
            match state.codes.iter_mut().find(|entry| entry.code.id == id) {
                Some(entry) if entry.attempts < max_attempts => {
                    entry.attempts += 1;
                    true
                }
                _ => false,
            },
        )
    }

    async fn consume_code(&self, id: &str, _now_ms: i64) -> StoreResult<bool> {
        let mut state = self.available()?;
        Ok(
            match state
                .codes
                .iter_mut()
                .find(|entry| entry.code.id == id && !entry.consumed)
            {
                Some(entry) => {
                    entry.consumed = true;
                    true
                }
                None => false,
            },
        )
    }

    async fn find_or_create_account(
        &self,
        email: &str,
        new_id: &str,
        _now_ms: i64,
    ) -> StoreResult<(Account, bool)> {
        let mut state = self.available()?;
        if let Some(account) = state.accounts.iter().find(|account| account.email == email) {
            return Ok((account.clone(), false));
        }
        let account = Account {
            id: new_id.to_owned(),
            email: email.to_owned(),
        };
        state.accounts.push(account.clone());
        Ok((account, true))
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        self.available()?.sessions.push(session.clone());
        Ok(())
    }

    async fn session(&self, token_digest: &str, now_ms: i64) -> StoreResult<Option<SessionRecord>> {
        let state = self.available()?;
        let Some(session) = state
            .sessions
            .iter()
            .find(|session| session.token_digest == token_digest && session.expires_at_ms > now_ms)
        else {
            return Ok(None);
        };
        Ok(state
            .accounts
            .iter()
            .find(|account| account.id == session.account_id)
            .map(|account| SessionRecord {
                account: account.clone(),
                expires_at_ms: session.expires_at_ms,
            }))
    }

    async fn delete_session(&self, token_digest: &str) -> StoreResult<()> {
        self.available()?
            .sessions
            .retain(|session| session.token_digest != token_digest);
        Ok(())
    }

    async fn delete_stale(&self, codes_created_before_ms: i64, now_ms: i64) -> StoreResult<()> {
        let mut state = self.available()?;
        state
            .codes
            .retain(|entry| entry.code.created_at_ms >= codes_created_before_ms);
        state
            .sessions
            .retain(|session| session.expires_at_ms > now_ms);
        Ok(())
    }
}
