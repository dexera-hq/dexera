//! Accounts, codes, sessions and sign-in attempts in D1.

use async_trait::async_trait;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;

use super::{D1Store, counted, failed, optional_text, refusal, stored, text, time};
use crate::{
    auth::{
        credentials::{ClientDigest, CodeDigest, EmailAddress, TokenDigest, Username},
        password::PasswordHash,
    },
    clock::Timestamp,
    limits::{Admission, Window},
    moderation::PlatformRole,
    sql,
    store::{
        AccountId, AccountRecord, ActiveCode, Attempt, AuthStore, AvatarId, CodeId, CodeLimits,
        Login, NewAccount, NewEmailCode, NewSession, PasswordChange, Registered, SessionRecord,
        StoreError, StoreResult,
    },
};

#[derive(Deserialize)]
struct PingRow {
    #[serde(rename = "ok")]
    _ok: i64,
}

#[derive(Deserialize)]
struct CodeRow {
    id: String,
    code_digest: String,
    expires_at: i64,
    consumed_at: Option<i64>,
}

#[derive(Deserialize)]
struct AccountRow {
    id: String,
    email: String,
    username: Option<String>,
    avatar_id: Option<String>,
    staff_role: Option<String>,
}

impl AccountRow {
    fn into_record(self) -> StoreResult<AccountRecord> {
        Ok(AccountRecord {
            id: AccountId::from_stored(&self.id)?,
            email: EmailAddress::from_stored(self.email),
            username: self.username.map(Username::from_stored),
            avatar: self
                .avatar_id
                .map(|id| AvatarId::from_stored(&id))
                .transpose()?,
            role: self.staff_role.map_or(Ok(PlatformRole::Member), |role| {
                stored(&role, PlatformRole::parse)
            })?,
        })
    }
}

/// Columns of an account as `AccountRow` reads them.
macro_rules! account_columns {
    () => {
        "accounts.id AS id, accounts.email AS email, accounts.username AS username, \
         accounts.avatar_id AS avatar_id, accounts.staff_role AS staff_role"
    };
}

#[derive(Deserialize)]
struct CredentialsRow {
    #[serde(flatten)]
    account: AccountRow,
    password_hash: Option<String>,
}

#[derive(Deserialize)]
struct AvatarRow {
    avatar_id: Option<String>,
}

#[derive(Deserialize)]
struct SessionRow {
    #[serde(flatten)]
    account: AccountRow,
    expires_at: i64,
}

#[async_trait]
impl AuthStore for D1Store {
    async fn ping(&self) -> StoreResult<()> {
        // Preparing against a migrated table proves the schema; the query reads at most one row.
        self.first::<PingRow>(
            "ping",
            "SELECT EXISTS (SELECT 1 FROM accounts LIMIT 1) AS ok",
            Vec::new(),
        )
        .await?
        .map(drop)
        .ok_or(StoreError)
    }

    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<Admission> {
        let email = text(code.email.as_str());
        let client = optional_text(code.client.as_ref().map(ClientDigest::as_str));
        // One statement, so the limit checks and the insert are atomic in D1.
        let stored = self
            .changes(
                "insert_code",
                "INSERT INTO email_codes \
                   (id, email, code_digest, client_digest, created_at, expires_at, attempts) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0 \
                 WHERE (SELECT COUNT(*) FROM email_codes \
                        WHERE email = ?2 AND created_at >= ?7) < ?8 \
                   AND (SELECT COUNT(*) FROM email_codes \
                        WHERE email = ?2 AND created_at >= ?9) < ?10 \
                   AND (?4 IS NULL OR (SELECT COUNT(*) FROM email_codes \
                        WHERE client_digest = ?4 AND created_at >= ?11) < ?12)",
                vec![
                    text(&code.id.to_string()),
                    email.clone(),
                    text(code.digest.as_str()),
                    client.clone(),
                    time(code.created_at),
                    time(code.expires_at),
                    time(limits.cooldown.since()),
                    JsValue::from(limits.cooldown.max()),
                    time(limits.email.since()),
                    JsValue::from(limits.email.max()),
                    time(limits.client.since()),
                    JsValue::from(limits.client.max()),
                ],
            )
            .await?;
        if stored == 1 {
            return Ok(Admission::Admitted(()));
        }
        let by_email = counted!("email_codes", "email = ?3");
        let refused = [
            self.full(&limits.cooldown, by_email, vec![email.clone()])
                .await?,
            self.full(&limits.email, by_email, vec![email]).await?,
            self.full(
                &limits.client,
                counted!("email_codes", "client_digest = ?3"),
                vec![client],
            )
            .await?,
        ];
        Ok(refusal(refused, &limits.cooldown))
    }

    async fn revoke_code(&self, id: CodeId, now: Timestamp) -> StoreResult<()> {
        self.changes(
            "revoke_code",
            "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at IS NULL",
            vec![text(&id.to_string()), time(now)],
        )
        .await
        .map(drop)
    }

    async fn latest_active_code(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<Option<ActiveCode>> {
        let row: Option<CodeRow> = self
            .first(
                "latest_active_code",
                "SELECT id, code_digest, expires_at, consumed_at FROM email_codes \
                 WHERE email = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                vec![text(email.as_str())],
            )
            .await?;
        row.filter(|row| row.consumed_at.is_none() && Timestamp::from_unix_ms(row.expires_at) > now)
            .map(|row| {
                Ok(ActiveCode {
                    id: CodeId::from_stored(&row.id)?,
                    digest: CodeDigest::from_stored(row.code_digest),
                })
            })
            .transpose()
    }

    async fn reserve_attempt(&self, id: CodeId, max_attempts: u32) -> StoreResult<bool> {
        self.changes(
            "reserve_attempt",
            "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?1 AND attempts < ?2",
            vec![text(&id.to_string()), JsValue::from(max_attempts)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn consume_code(&self, id: CodeId, now: Timestamp) -> StoreResult<bool> {
        self.changes(
            "consume_code",
            "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at IS NULL",
            vec![text(&id.to_string()), time(now)],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn account_by_email(&self, email: &EmailAddress) -> StoreResult<Option<AccountRecord>> {
        self.first::<AccountRow>(
            "account_by_email",
            concat!(
                "SELECT ",
                account_columns!(),
                " FROM accounts WHERE email = ?1"
            ),
            vec![text(email.as_str())],
        )
        .await?
        .map(AccountRow::into_record)
        .transpose()
    }

    async fn username_taken(&self, key: &str) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "username_taken",
                "SELECT 1 AS ok FROM accounts WHERE username_key = ?1",
                vec![text(key)],
            )
            .await?
            .is_some())
    }

    async fn register_account(
        &self,
        account: &NewAccount,
        code: CodeId,
        window: Window,
    ) -> StoreResult<Registered> {
        let email = text(account.email.as_str());
        let username_key = text(&account.username.key());
        let hash = optional_text(account.password.as_ref().map(PasswordHash::as_str));
        let code = text(&code.to_string());
        // One transaction. The code is claimed first, only while it is unspent and nothing stands
        // in the way: the name is free and no account with a username has the address. The
        // account is stored only under that claim, which the last statement turns into the time
        // the code was spent. Transactions are serialized, so no other request sees a claim.
        let results = self
            .batch(
                "register_account",
                vec![
                    (
                        "UPDATE email_codes SET consumed_at = -1 \
                         WHERE id = ?1 AND consumed_at IS NULL \
                           AND NOT EXISTS (SELECT 1 FROM accounts WHERE username_key = ?2) \
                           AND NOT EXISTS ( \
                             SELECT 1 FROM accounts WHERE email = ?3 AND username IS NOT NULL) \
                           AND (SELECT COUNT(DISTINCT accounts.id) FROM email_codes AS sent \
                             JOIN accounts ON accounts.email = sent.email \
                             WHERE sent.client_digest = email_codes.client_digest \
                               AND sent.consumed_at IS NOT NULL AND sent.created_at >= ?4 \
                               AND accounts.created_at >= ?4) < ?5",
                        vec![
                            code.clone(),
                            username_key.clone(),
                            email.clone(),
                            time(window.since()),
                            JsValue::from(window.max()),
                        ],
                    ),
                    // A new address gets an account; one made before usernames existed gains the
                    // username, and the password when there is one.
                    (
                        "INSERT INTO accounts \
                           (id, email, username, username_key, password_hash, created_at) \
                         SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS ( \
                           SELECT 1 FROM email_codes WHERE id = ?7 AND consumed_at = -1) \
                         ON CONFLICT (email) DO UPDATE SET \
                           username = excluded.username, username_key = excluded.username_key, \
                           password_hash = COALESCE(excluded.password_hash, password_hash)",
                        vec![
                            text(&account.id.to_string()),
                            email,
                            text(account.username.as_str()),
                            username_key,
                            hash,
                            time(account.created_at),
                            code.clone(),
                        ],
                    ),
                    (
                        "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at = -1",
                        vec![code.clone(), time(window.now)],
                    ),
                ],
            )
            .await?;
        let claimed = Self::changed(&results, 0, "register_account")? == 1;
        let stored = self.account_by_email(&account.email).await?;
        if !claimed {
            let full = self
                .full(
                    &window,
                    "SELECT DISTINCT accounts.id, accounts.created_at AS created_at \
                     FROM email_codes AS code \
                     JOIN email_codes AS sent ON sent.client_digest = code.client_digest \
                     JOIN accounts ON accounts.email = sent.email \
                     WHERE code.id = ?3 AND code.consumed_at IS NULL \
                       AND sent.consumed_at IS NOT NULL AND sent.created_at >= ?1 \
                       AND accounts.created_at >= ?1 \
                     ORDER BY accounts.created_at DESC LIMIT 1 OFFSET ?2",
                    vec![code],
                )
                .await?;
            if let Some(full) = full {
                return Ok(Registered::Refused(full));
            }
        }
        Ok(match stored {
            Some(stored) if claimed && stored.id == account.id => Registered::Created(stored),
            Some(stored) if claimed => Registered::Completed(stored),
            Some(stored) if stored.username.is_some() => Registered::EmailTaken,
            _ if self.username_taken(&account.username.key()).await? => Registered::UsernameTaken,
            // Nothing stood in the way but the code: another request spent it first.
            _ => Registered::CodeUsed,
        })
    }

    async fn password_account(
        &self,
        login: &Login,
    ) -> StoreResult<Option<(AccountRecord, Option<PasswordHash>)>> {
        let row = match login {
            Login::Email(email) => {
                self.first::<CredentialsRow>(
                    "password_account_by_email",
                    concat!(
                        "SELECT ",
                        account_columns!(),
                        ", password_hash FROM accounts WHERE email = ?1"
                    ),
                    vec![text(email.as_str())],
                )
                .await?
            }
            Login::Username(name) => {
                self.first::<CredentialsRow>(
                    "password_account_by_username",
                    concat!(
                        "SELECT ",
                        account_columns!(),
                        ", password_hash FROM accounts WHERE username_key = ?1"
                    ),
                    vec![text(&name.key())],
                )
                .await?
            }
        };
        row.map(|row| {
            Ok((
                row.account.into_record()?,
                row.password_hash.map(PasswordHash::from_stored),
            ))
        })
        .transpose()
    }

    async fn admit_attempt(&self, attempt: &Attempt<'_>) -> StoreResult<Admission> {
        let (key, window) = attempt.key;
        let key = text(key.as_str());
        let client = attempt
            .client
            .map(|(client, window)| (text(client.as_str()), window));
        // Without a client, `?2` is null and the rest of its check is not read.
        let (digest, of_client) = client.clone().unwrap_or((JsValue::NULL, window));
        // One statement, so the limit checks and the insert are atomic in D1.
        let stored = self
            .changes(
                "admit_attempt",
                "INSERT INTO password_attempts (login_digest, client_digest, created_at) \
                 SELECT ?1, ?2, ?3 \
                 WHERE (SELECT COUNT(*) FROM password_attempts \
                        WHERE login_digest = ?1 AND created_at >= ?4) < ?5 \
                   AND (?2 IS NULL OR (SELECT COUNT(*) FROM password_attempts \
                        WHERE client_digest = ?2 AND created_at >= ?6) < ?7)",
                vec![
                    key.clone(),
                    digest,
                    time(window.now),
                    time(window.since()),
                    JsValue::from(window.max()),
                    time(of_client.since()),
                    JsValue::from(of_client.max()),
                ],
            )
            .await?;
        if stored == 1 {
            return Ok(Admission::Admitted(()));
        }
        let by_key = counted!("password_attempts", "login_digest = ?3");
        let by_client = counted!("password_attempts", "client_digest = ?3");
        let refused = [
            self.full(&window, by_key, vec![key]).await?,
            match client {
                Some((client, window)) => self.full(&window, by_client, vec![client]).await?,
                None => None,
            },
        ];
        Ok(refusal(refused, &window))
    }

    async fn set_avatar(
        &self,
        account: AccountId,
        avatar: Option<AvatarId>,
    ) -> StoreResult<Option<AvatarId>> {
        let account = text(&account.to_string());
        // A batch is one transaction, so the picture read is the one the update replaced.
        let results = self
            .batch(
                "set_avatar",
                vec![
                    (
                        "SELECT avatar_id FROM accounts WHERE id = ?1",
                        vec![account.clone()],
                    ),
                    (
                        "UPDATE accounts SET avatar_id = ?2 WHERE id = ?1",
                        vec![
                            account,
                            optional_text(avatar.map(|id| id.to_string()).as_deref()),
                        ],
                    ),
                ],
            )
            .await?;
        let previous = results
            .first()
            .ok_or(StoreError)?
            .results::<AvatarRow>()
            .map_err(failed("set_avatar"))?;
        // No row means no account: the session's account was deleted meanwhile.
        let row = previous.into_iter().next().ok_or(StoreError)?;
        row.avatar_id
            .map(|id| AvatarId::from_stored(&id))
            .transpose()
    }

    async fn avatar_in_use(&self, avatar: AvatarId) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "avatar_in_use",
                "SELECT 1 AS ok FROM accounts WHERE avatar_id = ?1",
                vec![text(&avatar.to_string())],
            )
            .await?
            .is_some())
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        self.changes(
            "insert_session",
            "INSERT INTO sessions (token_digest, account_id, created_at, expires_at) \
             VALUES (?1, ?2, ?3, ?4)",
            vec![
                text(session.token.as_str()),
                text(&session.account.to_string()),
                time(session.created_at),
                time(session.expires_at),
            ],
        )
        .await
        .map(drop)
    }

    async fn insert_password_session(
        &self,
        session: &NewSession,
        hash: &PasswordHash,
    ) -> StoreResult<bool> {
        self.changes(
            "insert_password_session",
            "INSERT INTO sessions (token_digest, account_id, created_at, expires_at) \
             SELECT ?1, ?2, ?3, ?4 WHERE EXISTS ( \
               SELECT 1 FROM accounts WHERE id = ?2 AND password_hash = ?5)",
            vec![
                text(session.token.as_str()),
                text(&session.account.to_string()),
                time(session.created_at),
                time(session.expires_at),
                text(hash.as_str()),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn change_password(&self, change: &PasswordChange) -> StoreResult<bool> {
        let session = &change.replacement;
        let account = text(&session.account.to_string());
        let hash = text(change.hash.as_str());
        let code = optional_text(change.code.map(|id| id.to_string()).as_deref());
        // One transaction. The later statements run only once the first stored this request's
        // hash, whose salt no other request shares.
        let results = self
            .batch(
                "change_password",
                vec![
                    (
                        "UPDATE accounts SET password_hash = ?2 \
                         WHERE id = ?1 AND password_hash IS ?3 \
                           AND (?4 IS NOT NULL OR ?6 IS NOT NULL) \
                           AND (?4 IS NULL OR EXISTS (SELECT 1 FROM sessions \
                             WHERE token_digest = ?4 AND account_id = ?1 AND expires_at > ?5)) \
                           AND (?6 IS NULL OR EXISTS (SELECT 1 FROM email_codes \
                             WHERE id = ?6 AND consumed_at IS NULL))",
                        vec![
                            account.clone(),
                            hash.clone(),
                            optional_text(change.expected.as_ref().map(PasswordHash::as_str)),
                            optional_text(change.session.as_ref().map(TokenDigest::as_str)),
                            time(session.created_at),
                            code.clone(),
                        ],
                    ),
                    (
                        "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND EXISTS ( \
                           SELECT 1 FROM accounts WHERE id = ?3 AND password_hash = ?4)",
                        vec![
                            code,
                            time(session.created_at),
                            account.clone(),
                            hash.clone(),
                        ],
                    ),
                    (
                        "DELETE FROM sessions WHERE account_id = ?1 AND EXISTS ( \
                           SELECT 1 FROM accounts WHERE id = ?1 AND password_hash = ?2)",
                        vec![account.clone(), hash.clone()],
                    ),
                    (
                        "INSERT INTO sessions (token_digest, account_id, created_at, expires_at) \
                         SELECT ?1, ?2, ?3, ?4 WHERE EXISTS ( \
                           SELECT 1 FROM accounts WHERE id = ?2 AND password_hash = ?5)",
                        vec![
                            text(session.token.as_str()),
                            account,
                            time(session.created_at),
                            time(session.expires_at),
                            hash,
                        ],
                    ),
                ],
            )
            .await?;
        Ok(Self::changed(&results, 0, "change_password")? == 1)
    }

    async fn change_username(
        &self,
        account: AccountId,
        session: &TokenDigest,
        username: &Username,
        now: Timestamp,
    ) -> StoreResult<bool> {
        self.changes(
            "change_username",
            "UPDATE accounts SET username = ?2, username_key = ?3 WHERE id = ?1 \
               AND NOT EXISTS (SELECT 1 FROM accounts WHERE username_key = ?3 AND id <> ?1) \
               AND EXISTS (SELECT 1 FROM sessions \
                 WHERE token_digest = ?4 AND account_id = ?1 AND expires_at > ?5)",
            vec![
                text(&account.to_string()),
                text(username.as_str()),
                text(&username.key()),
                text(session.as_str()),
                time(now),
            ],
        )
        .await
        .map(|changes| changes == 1)
    }

    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>> {
        let row: Option<SessionRow> = self
            .first(
                "session",
                concat!(
                    "SELECT ",
                    account_columns!(),
                    ", sessions.expires_at AS expires_at \
                     FROM sessions JOIN accounts ON accounts.id = sessions.account_id \
                     WHERE sessions.token_digest = ?1 AND sessions.expires_at > ?2"
                ),
                vec![text(token.as_str()), time(now)],
            )
            .await?;
        row.map(|row| {
            Ok(SessionRecord {
                account: row.account.into_record()?,
                expires_at: Timestamp::from_unix_ms(row.expires_at),
            })
        })
        .transpose()
    }

    async fn session_active(&self, token: &TokenDigest, now: Timestamp) -> StoreResult<bool> {
        Ok(self
            .first::<PingRow>(
                "session_active",
                sql::SESSION_ACTIVE,
                vec![text(token.as_str()), time(now)],
            )
            .await?
            .is_some())
    }

    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()> {
        self.changes(
            "delete_session",
            "DELETE FROM sessions WHERE token_digest = ?1",
            vec![text(token.as_str())],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(&self, created_before: Timestamp, now: Timestamp) -> StoreResult<()> {
        self.changes(
            "delete_stale_codes",
            "DELETE FROM email_codes WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await?;
        self.changes(
            "delete_stale_password_attempts",
            "DELETE FROM password_attempts WHERE created_at < ?1",
            vec![time(created_before)],
        )
        .await?;
        self.changes(
            "delete_expired_sessions",
            "DELETE FROM sessions WHERE expires_at <= ?1",
            vec![time(now)],
        )
        .await
        .map(drop)
    }
}
