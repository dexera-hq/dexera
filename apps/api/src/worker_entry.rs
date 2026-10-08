//! Cloudflare Worker adapters: D1 storage, Resend delivery and the fetch/scheduled events.

use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use futures_util::future::{Either, select};
use serde::Deserialize;
use tower_service::Service;
use worker::{
    Context, D1Database, Delay, Env, Fetch, Headers, HttpRequest, Method, Request, RequestInit,
    ScheduleContext, ScheduledEvent, event,
    send::{IntoSendFuture, SendWrapper},
    wasm_bindgen::JsValue,
};

use crate::{
    AppState, Services, auth,
    clock::SystemClock,
    config::{AuthSecret, DeliveryValues, EmailDelivery},
    mail::{Email, LogMailer, MailError, Mailer, resend_payload},
    router,
    store::{
        Account, AuthStore, CodeActivity, NewEmailCode, NewSession, SessionRecord, StoreError,
        StoreResult, StoredCode,
    },
    telemetry,
};

const RESEND_URL: &str = "https://api.resend.com/emails";
const RESEND_TIMEOUT: Duration = Duration::from_secs(8);

#[event(fetch)]
async fn fetch(
    request: HttpRequest,
    env: Env,
    _context: Context,
) -> worker::Result<axum::http::Response<axum::body::Body>> {
    telemetry::init_worker();
    Ok(router(state_from(&env)).call(request).await?)
}

#[event(scheduled)]
async fn scheduled(_event: ScheduledEvent, env: Env, _context: ScheduleContext) {
    telemetry::init_worker();
    match services_from(&env) {
        Ok(services) => match auth::delete_stale(&services).await {
            Ok(()) => tracing::info!("stale_auth_rows_deleted"),
            Err(_) => tracing::error!("stale_auth_cleanup_failed"),
        },
        Err(reason) => tracing::error!(reason, "api_unconfigured"),
    }
}

fn state_from(env: &Env) -> AppState {
    match services_from(env) {
        Ok(services) => AppState::ready(services),
        Err(reason) => {
            // Names the missing setting only; values are never logged.
            tracing::error!(reason, "api_unconfigured");
            AppState::unconfigured()
        }
    }
}

fn services_from(env: &Env) -> Result<Services, &'static str> {
    let text = |name: &str| env.var(name).ok().map(|value| value.to_string());
    let secret = |name: &str| env.secret(name).ok().map(|value| value.to_string());

    let auth_secret = secret("AUTH_SECRET");
    let secret = AuthSecret::parse(auth_secret.as_deref()).map_err(|error| error.0)?;
    let mode = text("EMAIL_DELIVERY");
    let environment = text("DEXERA_ENVIRONMENT");
    let api_key = env
        .secret("RESEND_API_KEY")
        .ok()
        .map(|value| value.to_string());
    let from = text("EMAIL_FROM");
    let delivery = EmailDelivery::parse(DeliveryValues {
        mode: mode.as_deref(),
        environment: environment.as_deref(),
        resend_api_key: api_key.as_deref(),
        from: from.as_deref(),
    })
    .map_err(|error| error.0)?;
    let database = env.d1("DB").map_err(|_| "D1 binding DB is missing")?;

    let mailer: Arc<dyn Mailer> = match delivery {
        EmailDelivery::Resend { api_key, from } => Arc::new(ResendMailer { api_key, from }),
        EmailDelivery::Log => Arc::new(LogMailer),
    };
    Ok(Services {
        store: Arc::new(D1Store(SendWrapper(database))),
        mailer,
        clock: Arc::new(SystemClock),
        secret,
    })
}

struct ResendMailer {
    api_key: String,
    from: String,
}

#[async_trait]
impl Mailer for ResendMailer {
    async fn send(&self, email: &Email) -> Result<(), MailError> {
        let request = async {
            let headers = Headers::new();
            headers.set("Authorization", &format!("Bearer {}", self.api_key))?;
            headers.set("Content-Type", "application/json")?;
            headers.set("Idempotency-Key", &email.idempotency_key)?;
            headers.set("User-Agent", "dexera-api")?;
            let body = resend_payload(email, &self.from).to_string();
            let mut init = RequestInit::new();
            init.with_method(Method::Post)
                .with_headers(headers)
                .with_body(Some(JsValue::from_str(&body)));
            let request = Request::new_with_init(RESEND_URL, &init)?;
            let response = Fetch::Request(request).send().await?;
            Ok::<u16, worker::Error>(response.status_code())
        };
        let outcome = async {
            let request = std::pin::pin!(request);
            let timeout = std::pin::pin!(Delay::from(RESEND_TIMEOUT));
            match select(request, timeout).await {
                Either::Left((result, _)) => Some(result),
                Either::Right(_) => None,
            }
        }
        .into_send()
        .await;
        match outcome {
            Some(Ok(status)) if (200..300).contains(&status) => Ok(()),
            Some(Ok(status)) => {
                tracing::error!(status, "resend_rejected");
                Err(MailError)
            }
            Some(Err(_)) => {
                tracing::error!("resend_unreachable");
                Err(MailError)
            }
            None => {
                tracing::error!("resend_timeout");
                Err(MailError)
            }
        }
    }
}

/// D1 adapter. Values are bound as parameters; times are Unix milliseconds stored as numbers.
struct D1Store(SendWrapper<D1Database>);

#[derive(Deserialize)]
struct ActivityRow {
    email_count: Option<f64>,
    client_count: Option<f64>,
    oldest_email: Option<f64>,
    oldest_client: Option<f64>,
    latest_email: Option<f64>,
}

#[derive(Deserialize)]
struct CodeRow {
    id: String,
    code_digest: String,
    expires_at: f64,
    consumed_at: Option<f64>,
}

#[derive(Deserialize)]
struct AccountRow {
    id: String,
    email: String,
}

#[derive(Deserialize)]
struct SessionRow {
    id: String,
    email: String,
    expires_at: f64,
}

#[derive(Deserialize)]
struct PingRow {
    ok: f64,
}

fn number(value: i64) -> JsValue {
    // Millisecond timestamps stay far below 2^53, so the conversion is exact.
    JsValue::from_f64(value as f64)
}

fn whole(value: f64) -> i64 {
    value as i64
}

fn count(value: Option<f64>) -> u32 {
    value.map_or(0, |value| value as u32)
}

fn failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "d1_failed");
        StoreError
    }
}

impl D1Store {
    fn db(&self) -> &D1Database {
        &self.0.0
    }

    async fn changes(
        &self,
        operation: &'static str,
        sql: &str,
        values: &[JsValue],
    ) -> StoreResult<usize> {
        let result = self
            .db()
            .prepare(sql)
            .bind(values)
            .map_err(failed(operation))?
            .run()
            .await
            .map_err(failed(operation))?;
        Ok(result
            .meta()
            .map_err(failed(operation))?
            .and_then(|meta| meta.changes)
            .unwrap_or(0))
    }

    async fn first<T: for<'de> Deserialize<'de>>(
        &self,
        operation: &'static str,
        sql: &str,
        values: &[JsValue],
    ) -> StoreResult<Option<T>> {
        self.db()
            .prepare(sql)
            .bind(values)
            .map_err(failed(operation))?
            .first::<T>(None)
            .await
            .map_err(failed(operation))
    }
}

#[async_trait]
impl AuthStore for D1Store {
    async fn ping(&self) -> StoreResult<()> {
        async {
            let row: Option<PingRow> = self
                .first("ping", "SELECT COUNT(*) AS ok FROM accounts LIMIT 1", &[])
                .await?;
            row.map(|row| row.ok).ok_or(StoreError).map(drop)
        }
        .into_send()
        .await
    }

    async fn code_activity(
        &self,
        email: &str,
        client_digest: Option<&str>,
        since_ms: i64,
    ) -> StoreResult<CodeActivity> {
        async {
            let client = client_digest.map_or(JsValue::NULL, JsValue::from_str);
            let row: Option<ActivityRow> = self
                .first(
                    "code_activity",
                    "SELECT \
                       SUM(CASE WHEN email = ?1 THEN 1 ELSE 0 END) AS email_count, \
                       MIN(CASE WHEN email = ?1 THEN created_at END) AS oldest_email, \
                       MAX(CASE WHEN email = ?1 THEN created_at END) AS latest_email, \
                       SUM(CASE WHEN client_digest = ?2 THEN 1 ELSE 0 END) AS client_count, \
                       MIN(CASE WHEN client_digest = ?2 THEN created_at END) AS oldest_client \
                     FROM email_codes \
                     WHERE created_at >= ?3 AND (email = ?1 OR client_digest = ?2)",
                    &[JsValue::from_str(email), client, number(since_ms)],
                )
                .await?;
            Ok(row.map_or_else(CodeActivity::default, |row| CodeActivity {
                email_count: count(row.email_count),
                client_count: count(row.client_count),
                oldest_email_created_at_ms: row.oldest_email.map(whole),
                oldest_client_created_at_ms: row.oldest_client.map(whole),
                latest_email_created_at_ms: row.latest_email.map(whole),
            }))
        }
        .into_send()
        .await
    }

    async fn insert_code(&self, code: &NewEmailCode) -> StoreResult<()> {
        async {
            self.changes(
                "insert_code",
                "INSERT INTO email_codes \
                   (id, email, code_digest, client_digest, created_at, expires_at, attempts) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
                &[
                    JsValue::from_str(&code.id),
                    JsValue::from_str(&code.email),
                    JsValue::from_str(&code.code_digest),
                    code.client_digest
                        .as_deref()
                        .map_or(JsValue::NULL, JsValue::from_str),
                    number(code.created_at_ms),
                    number(code.expires_at_ms),
                ],
            )
            .await
            .map(drop)
        }
        .into_send()
        .await
    }

    async fn delete_code(&self, id: &str) -> StoreResult<()> {
        async {
            self.changes(
                "delete_code",
                "DELETE FROM email_codes WHERE id = ?1",
                &[JsValue::from_str(id)],
            )
            .await
            .map(drop)
        }
        .into_send()
        .await
    }

    async fn latest_active_code(
        &self,
        email: &str,
        now_ms: i64,
    ) -> StoreResult<Option<StoredCode>> {
        async {
            let row: Option<CodeRow> = self
                .first(
                    "latest_active_code",
                    "SELECT id, code_digest, expires_at, consumed_at FROM email_codes \
                     WHERE email = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    &[JsValue::from_str(email)],
                )
                .await?;
            Ok(row
                .filter(|row| row.consumed_at.is_none() && whole(row.expires_at) > now_ms)
                .map(|row| StoredCode {
                    id: row.id,
                    code_digest: row.code_digest,
                }))
        }
        .into_send()
        .await
    }

    async fn reserve_attempt(&self, id: &str, max_attempts: u32) -> StoreResult<bool> {
        async {
            self.changes(
                "reserve_attempt",
                "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?1 AND attempts < ?2",
                &[JsValue::from_str(id), JsValue::from(max_attempts)],
            )
            .await
            .map(|changes| changes == 1)
        }
        .into_send()
        .await
    }

    async fn consume_code(&self, id: &str, now_ms: i64) -> StoreResult<bool> {
        async {
            self.changes(
                "consume_code",
                "UPDATE email_codes SET consumed_at = ?2 WHERE id = ?1 AND consumed_at IS NULL",
                &[JsValue::from_str(id), number(now_ms)],
            )
            .await
            .map(|changes| changes == 1)
        }
        .into_send()
        .await
    }

    async fn find_or_create_account(
        &self,
        email: &str,
        new_id: &str,
        now_ms: i64,
    ) -> StoreResult<(Account, bool)> {
        async {
            self.changes(
                "create_account",
                "INSERT INTO accounts (id, email, created_at) VALUES (?1, ?2, ?3) \
                 ON CONFLICT(email) DO NOTHING",
                &[
                    JsValue::from_str(new_id),
                    JsValue::from_str(email),
                    number(now_ms),
                ],
            )
            .await?;
            let row: AccountRow = self
                .first(
                    "find_account",
                    "SELECT id, email FROM accounts WHERE email = ?1",
                    &[JsValue::from_str(email)],
                )
                .await?
                .ok_or(StoreError)?;
            let created = row.id == new_id;
            Ok((
                Account {
                    id: row.id,
                    email: row.email,
                },
                created,
            ))
        }
        .into_send()
        .await
    }

    async fn insert_session(&self, session: &NewSession) -> StoreResult<()> {
        async {
            self.changes(
                "insert_session",
                "INSERT INTO sessions (token_digest, account_id, created_at, expires_at) \
                 VALUES (?1, ?2, ?3, ?4)",
                &[
                    JsValue::from_str(&session.token_digest),
                    JsValue::from_str(&session.account_id),
                    number(session.created_at_ms),
                    number(session.expires_at_ms),
                ],
            )
            .await
            .map(drop)
        }
        .into_send()
        .await
    }

    async fn session(&self, token_digest: &str, now_ms: i64) -> StoreResult<Option<SessionRecord>> {
        async {
            let row: Option<SessionRow> = self
                .first(
                    "session",
                    "SELECT accounts.id AS id, accounts.email AS email, sessions.expires_at AS expires_at \
                     FROM sessions JOIN accounts ON accounts.id = sessions.account_id \
                     WHERE sessions.token_digest = ?1 AND sessions.expires_at > ?2",
                    &[JsValue::from_str(token_digest), number(now_ms)],
                )
                .await?;
            Ok(row.map(|row| SessionRecord {
                account: Account {
                    id: row.id,
                    email: row.email,
                },
                expires_at_ms: whole(row.expires_at),
            }))
        }
        .into_send()
        .await
    }

    async fn delete_session(&self, token_digest: &str) -> StoreResult<()> {
        async {
            self.changes(
                "delete_session",
                "DELETE FROM sessions WHERE token_digest = ?1",
                &[JsValue::from_str(token_digest)],
            )
            .await
            .map(drop)
        }
        .into_send()
        .await
    }

    async fn delete_stale(&self, codes_created_before_ms: i64, now_ms: i64) -> StoreResult<()> {
        async {
            self.changes(
                "delete_stale_codes",
                "DELETE FROM email_codes WHERE created_at < ?1",
                &[number(codes_created_before_ms)],
            )
            .await?;
            self.changes(
                "delete_expired_sessions",
                "DELETE FROM sessions WHERE expires_at <= ?1",
                &[number(now_ms)],
            )
            .await
            .map(drop)
        }
        .into_send()
        .await
    }
}
