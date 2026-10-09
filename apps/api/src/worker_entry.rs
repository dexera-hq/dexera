//! Cloudflare Worker adapters: D1 storage, Resend delivery, timers, provider selection and the
//! fetch/scheduled events.

use std::{cell::OnceCell, future::Future, sync::Arc, time::Duration};

use async_trait::async_trait;
use futures_util::future::{BoxFuture, Either, FutureExt, select};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tower_service::Service;
use worker::{
    Context, D1Database, Delay, Env, Fetch, Headers, HttpRequest, Method, Request, RequestInit,
    ScheduleContext, ScheduledEvent, event,
    send::{IntoSendFuture, SendWrapper},
    wasm_bindgen::JsValue,
};

use crate::{
    AppState, Services,
    auth::{
        self,
        credentials::{ClientDigest, CodeDigest, EmailAddress, TokenDigest},
    },
    clock::{Clock, SystemClock, Timer, Timestamp},
    config::{Config, EmailDelivery, Provider, Setting},
    mail::{Email, LogMailer, MailError, Mailer, resend_payload},
    market::MarketData,
    mock::{assistant::MockAssistant, market::MockMarket},
    router,
    store::{
        AccountId, AccountRecord, ActiveCode, AuthStore, CodeActivity, CodeId, CodeLimits,
        NewEmailCode, NewSession, RequestWindow, SessionRecord, StoreError, StoreResult,
    },
    telemetry,
};

/// D1 binding declared in `wrangler.jsonc`.
const DATABASE_BINDING: &str = "DB";
const RESEND_URL: &str = "https://api.resend.com/emails";
const RESEND_TIMEOUT: Duration = Duration::from_secs(8);

#[event(fetch)]
async fn fetch(
    request: HttpRequest,
    env: Env,
    _context: Context,
) -> worker::Result<axum::http::Response<axum::body::Body>> {
    telemetry::init_worker();
    Ok(router(state(&env)).call(request).await?)
}

#[event(scheduled)]
async fn scheduled(_event: ScheduledEvent, env: Env, _context: ScheduleContext) {
    telemetry::init_worker();
    match services(&env) {
        Ok(services) => match auth::delete_stale(&services).await {
            Ok(()) => tracing::info!("stale_auth_rows_deleted"),
            Err(_) => tracing::error!("stale_auth_cleanup_failed"),
        },
        Err(reason) => tracing::error!(reason, "api_unconfigured"),
    }
}

thread_local! {
    /// Settings and bindings are fixed for a deployment version, and changing a secret or
    /// variable starts a new version in new isolates, so each isolate builds its state once.
    static SERVICES: OnceCell<Result<Arc<Services>, &'static str>> = const { OnceCell::new() };
    static STATE: OnceCell<AppState> = const { OnceCell::new() };
}

fn services(env: &Env) -> Result<Arc<Services>, &'static str> {
    SERVICES.with(|cell| {
        cell.get_or_init(|| services_from(env).map(Arc::new))
            .clone()
    })
}

/// The router state: auth services and each configured provider. A domain that fails to
/// configure is logged once (naming the setting, never its value) and answers 503.
fn state(env: &Env) -> AppState {
    STATE.with(|cell| cell.get_or_init(|| state_from(env)).clone())
}

fn state_from(env: &Env) -> AppState {
    let mut state = match services(env) {
        Ok(services) => AppState::ready(services),
        Err(reason) => {
            tracing::error!(reason, "api_unconfigured");
            AppState::unconfigured()
        }
    };
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let timer: Arc<dyn Timer> = Arc::new(WorkerTimer);
    let read = |setting| setting_value(env, setting);
    let market: Option<Arc<dyn MarketData>> =
        match Provider::from_settings(read, Setting::MarketData) {
            Ok(Some(Provider::Mock)) => {
                Some(Arc::new(MockMarket::new(clock.clone(), timer.clone())))
            }
            Ok(None) => None,
            Err(error) => {
                tracing::error!(reason = error.0, "market_data_unconfigured");
                None
            }
        };
    if let Some(market) = &market {
        state = state.with_market(market.clone());
    }
    match (Provider::from_settings(read, Setting::Assistant), market) {
        (Ok(Some(Provider::Mock)), Some(market)) => {
            state = state.with_assistant(Arc::new(MockAssistant::new(market, clock, timer)));
        }
        (Ok(Some(Provider::Mock)), None) => {
            tracing::error!(
                reason = "ASSISTANT needs MARKET_DATA for evidence",
                "assistant_unconfigured"
            );
        }
        (Ok(None), _) => {}
        (Err(error), _) => tracing::error!(reason = error.0, "assistant_unconfigured"),
    }
    state
}

fn setting_value(env: &Env, setting: Setting) -> Option<String> {
    let value = if setting.is_secret() {
        env.secret(setting.name())
    } else {
        env.var(setting.name())
    };
    value.ok().map(|value| value.to_string())
}

/// Sleeps with the Workers runtime's `setTimeout`. Waiting uses no CPU time.
struct WorkerTimer;

impl Timer for WorkerTimer {
    fn sleep(&self, duration: Duration) -> BoxFuture<'static, ()> {
        Delay::from(duration).into_send().boxed()
    }
}

fn services_from(env: &Env) -> Result<Services, &'static str> {
    let config =
        Config::from_settings(|setting| setting_value(env, setting)).map_err(|error| error.0)?;
    let database = env
        .d1(DATABASE_BINDING)
        .map_err(|_| "D1 binding DB is missing")?;
    let mailer: Arc<dyn Mailer> = match config.delivery {
        EmailDelivery::Resend { api_key, from } => Arc::new(ResendMailer { api_key, from }),
        EmailDelivery::Log => Arc::new(LogMailer),
    };
    Ok(Services {
        store: Arc::new(D1Store(SendWrapper(database))),
        mailer,
        clock: Arc::new(SystemClock),
        secret: config.secret,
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

fn text(value: &str) -> JsValue {
    JsValue::from_str(value)
}

fn optional_text(value: Option<&str>) -> JsValue {
    value.map_or(JsValue::NULL, text)
}

fn time(value: Timestamp) -> JsValue {
    // Millisecond timestamps stay far below 2^53, so the conversion is exact.
    JsValue::from_f64(value.unix_ms() as f64)
}

fn failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "d1_failed");
        StoreError
    }
}

impl D1Store {
    /// Runs a statement and returns the number of changed rows. D1 futures are not `Send`;
    /// Workers are single threaded, so the wrapper is sound.
    fn changes<'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<usize>> + Send + 'a {
        async move {
            let result = self
                .0
                .prepare(sql)
                .bind(&values)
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
        .into_send()
    }

    /// Runs a query and returns its first row.
    fn first<'a, T: DeserializeOwned + 'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<Option<T>>> + Send + 'a {
        async move {
            self.0
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .first::<T>(None)
                .await
                .map_err(failed(operation))
        }
        .into_send()
    }
}

#[derive(Deserialize)]
struct PingRow {
    #[serde(rename = "ok")]
    _ok: i64,
}

#[derive(Deserialize)]
struct ActivityRow {
    email_count: Option<u32>,
    oldest_email: Option<i64>,
    latest_email: Option<i64>,
    client_count: Option<u32>,
    oldest_client: Option<i64>,
    latest_client: Option<i64>,
}

fn window(count: Option<u32>, oldest: Option<i64>, latest: Option<i64>) -> RequestWindow {
    RequestWindow {
        count: count.unwrap_or(0),
        oldest: oldest.map(Timestamp::from_unix_ms),
        latest: latest.map(Timestamp::from_unix_ms),
    }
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
}

impl AccountRow {
    fn into_record(self) -> StoreResult<AccountRecord> {
        Ok(AccountRecord {
            id: AccountId::from_stored(&self.id)?,
            email: EmailAddress::from_stored(self.email),
        })
    }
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

    async fn code_activity(
        &self,
        email: &EmailAddress,
        client: Option<&ClientDigest>,
        since: Timestamp,
    ) -> StoreResult<CodeActivity> {
        let row: Option<ActivityRow> = self
            .first(
                "code_activity",
                "SELECT \
                   SUM(CASE WHEN email = ?1 THEN 1 ELSE 0 END) AS email_count, \
                   MIN(CASE WHEN email = ?1 THEN created_at END) AS oldest_email, \
                   MAX(CASE WHEN email = ?1 THEN created_at END) AS latest_email, \
                   SUM(CASE WHEN client_digest = ?2 THEN 1 ELSE 0 END) AS client_count, \
                   MIN(CASE WHEN client_digest = ?2 THEN created_at END) AS oldest_client, \
                   MAX(CASE WHEN client_digest = ?2 THEN created_at END) AS latest_client \
                 FROM email_codes \
                 WHERE created_at >= ?3 AND (email = ?1 OR client_digest = ?2)",
                vec![
                    text(email.as_str()),
                    optional_text(client.map(ClientDigest::as_str)),
                    time(since),
                ],
            )
            .await?;
        Ok(row.map_or_else(CodeActivity::default, |row| CodeActivity {
            email: window(row.email_count, row.oldest_email, row.latest_email),
            client: window(row.client_count, row.oldest_client, row.latest_client),
        }))
    }

    async fn insert_code_within(
        &self,
        code: &NewEmailCode,
        limits: &CodeLimits,
    ) -> StoreResult<bool> {
        // One statement, so the limit checks and the insert are atomic in D1.
        self.changes(
            "insert_code",
            "INSERT INTO email_codes \
               (id, email, code_digest, client_digest, created_at, expires_at, attempts) \
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, 0 \
             WHERE NOT EXISTS ( \
                 SELECT 1 FROM email_codes WHERE email = ?2 AND created_at > ?7) \
               AND (SELECT COUNT(*) FROM email_codes \
                    WHERE email = ?2 AND created_at >= ?8) < ?9 \
               AND (?4 IS NULL OR (SELECT COUNT(*) FROM email_codes \
                    WHERE client_digest = ?4 AND created_at >= ?8) < ?10)",
            vec![
                text(&code.id.to_string()),
                text(code.email.as_str()),
                text(code.digest.as_str()),
                optional_text(code.client.as_ref().map(ClientDigest::as_str)),
                time(code.created_at),
                time(code.expires_at),
                time(limits.cooldown_start),
                time(limits.window_start),
                JsValue::from(limits.max_per_email),
                JsValue::from(limits.max_per_client),
            ],
        )
        .await
        .map(|changes| changes == 1)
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

    async fn find_or_create_account(
        &self,
        email: &EmailAddress,
        now: Timestamp,
    ) -> StoreResult<(AccountRecord, bool)> {
        let candidate = AccountId::new();
        self.changes(
            "create_account",
            "INSERT INTO accounts (id, email, created_at) VALUES (?1, ?2, ?3) \
             ON CONFLICT(email) DO NOTHING",
            vec![
                text(&candidate.to_string()),
                text(email.as_str()),
                time(now),
            ],
        )
        .await?;
        let account = self
            .first::<AccountRow>(
                "find_account",
                "SELECT id, email FROM accounts WHERE email = ?1",
                vec![text(email.as_str())],
            )
            .await?
            .ok_or(StoreError)?
            .into_record()?;
        let created = account.id == candidate;
        Ok((account, created))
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

    async fn session(
        &self,
        token: &TokenDigest,
        now: Timestamp,
    ) -> StoreResult<Option<SessionRecord>> {
        let row: Option<SessionRow> = self
            .first(
                "session",
                "SELECT accounts.id AS id, accounts.email AS email, \
                   sessions.expires_at AS expires_at \
                 FROM sessions JOIN accounts ON accounts.id = sessions.account_id \
                 WHERE sessions.token_digest = ?1 AND sessions.expires_at > ?2",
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

    async fn delete_session(&self, token: &TokenDigest) -> StoreResult<()> {
        self.changes(
            "delete_session",
            "DELETE FROM sessions WHERE token_digest = ?1",
            vec![text(token.as_str())],
        )
        .await
        .map(drop)
    }

    async fn delete_stale(
        &self,
        codes_created_before: Timestamp,
        now: Timestamp,
    ) -> StoreResult<()> {
        self.changes(
            "delete_stale_codes",
            "DELETE FROM email_codes WHERE created_at < ?1",
            vec![time(codes_created_before)],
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
