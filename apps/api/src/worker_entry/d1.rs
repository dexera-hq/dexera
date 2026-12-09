//! The D1 adapter: what its statements share. Each store's statements are in its own module.

mod alerts;
mod auth;
mod blocks;
mod budget;
mod chat;
mod intelligence;
mod market;
mod moderation;
mod news;
mod notifications;
mod reports;
mod simulation;
mod wallets;
mod watchlists;

use std::{
    future::Future,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};

use serde::{Deserialize, de::DeserializeOwned};
use worker::{
    D1Database, D1PreparedStatement, D1Result, D1ResultMeta,
    send::{IntoSendFuture, SendWrapper},
    wasm_bindgen::JsValue,
};

use crate::{
    clock::Timestamp,
    limits::{Admission, Full, Window},
    store::{AvatarId, StoreError, StoreResult},
};

/// D1 adapter. Values are bound as parameters; times are Unix milliseconds stored as numbers.
pub(super) struct D1Store {
    database: SendWrapper<D1Database>,
    meter: Option<RowsWritten>,
}

/// The rows D1 reports written through the stores that share it, indexes included: one scheduled
/// invocation's count for one database, which `budget::record` adds to that database's ledger.
/// Each invocation makes its own, so a fetch or another cron running in the same isolate never
/// adds to it.
#[derive(Clone, Default)]
pub(super) struct RowsWritten(Arc<AtomicU64>);

impl RowsWritten {
    /// What has been written so far.
    pub(super) fn total(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }

    fn add(&self, meta: Option<&D1ResultMeta>, operation: &'static str) {
        let rows = meta.and_then(|meta| meta.rows_written);
        if rows.is_none() {
            // A result without the figure is counted as nothing; a write never lacks it.
            tracing::warn!(operation, "d1_rows_written_unreported");
        }
        let rows = rows.map_or(0, |rows| u64::try_from(rows).unwrap_or(u64::MAX));
        self.0.fetch_add(rows, Ordering::Relaxed);
    }
}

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

fn optional_time(value: Option<Timestamp>) -> JsValue {
    value.map_or(JsValue::NULL, time)
}

/// Milliseconds, ids, revisions and counts stay far below 2^53, so the conversion is exact.
fn number(value: impl Into<i64>) -> JsValue {
    JsValue::from_f64(value.into() as f64)
}

fn optional_number(value: Option<f64>) -> JsValue {
    value.map_or(JsValue::NULL, JsValue::from_f64)
}

/// A record id, or anything else stored as its text.
fn id(value: impl ToString) -> JsValue {
    text(&value.to_string())
}

/// Anything bound one way, or null.
fn optional<T>(value: Option<T>, bind: impl FnOnce(T) -> JsValue) -> JsValue {
    value.map_or(JsValue::NULL, bind)
}

#[derive(Deserialize)]
struct FoundRow {
    #[serde(rename = "ok")]
    _ok: i64,
}

/// A stored wire name, which only this adapter writes.
fn stored<T>(value: &str, parse: fn(&str) -> Option<T>) -> StoreResult<T> {
    parse(value).ok_or(StoreError)
}

fn avatar(id: Option<String>) -> StoreResult<Option<AvatarId>> {
    id.map(|id| AvatarId::from_stored(&id)).transpose()
}

fn failed(operation: &'static str) -> impl Fn(worker::Error) -> StoreError {
    move |_| {
        tracing::error!(operation, "d1_failed");
        StoreError
    }
}

impl D1Store {
    /// A store whose writes no ledger counts: what people do.
    pub(super) fn new(database: D1Database) -> Self {
        Self {
            database: SendWrapper(database),
            meter: None,
        }
    }

    /// A store that adds the rows D1 reports written by each statement to `meter`.
    pub(super) fn metered(database: D1Database, meter: RowsWritten) -> Self {
        Self {
            database: SendWrapper(database),
            meter: Some(meter),
        }
    }

    fn prepare(&self, sql: &'static str) -> D1PreparedStatement {
        self.database.prepare(sql)
    }

    /// Adds a result's written rows to the meter, if there is one.
    fn meter(&self, result: &D1Result, operation: &'static str) -> StoreResult<()> {
        if let Some(meter) = &self.meter {
            meter.add(
                result.meta().map_err(failed(operation))?.as_ref(),
                operation,
            );
        }
        Ok(())
    }

    /// Whether a `SELECT 1 AS ok` finds anything.
    async fn finds(
        &self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<bool> {
        let row: Option<FoundRow> = self.first(operation, sql, values).await?;
        Ok(row.is_some())
    }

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
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .run()
                .await
                .map_err(failed(operation))?;
            self.meter(&result, operation)?;
            Ok(result
                .meta()
                .map_err(failed(operation))?
                .and_then(|meta| meta.changes)
                .unwrap_or(0))
        }
        .into_send()
    }

    /// Runs a query and returns every row.
    fn all<'a, T: DeserializeOwned + 'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<Vec<T>>> + Send + 'a {
        async move {
            let result = self
                .prepare(sql)
                .bind(&values)
                .map_err(failed(operation))?
                .all()
                .await
                .map_err(failed(operation))?;
            self.meter(&result, operation)?;
            result.results::<T>().map_err(failed(operation))
        }
        .into_send()
    }

    /// Runs statements in order as one transaction and returns each one's result.
    fn batch<'a>(
        &'a self,
        operation: &'static str,
        statements: Vec<(&'static str, Vec<JsValue>)>,
    ) -> impl Future<Output = StoreResult<Vec<D1Result>>> + Send + 'a {
        async move {
            let prepared = statements
                .into_iter()
                .map(|(sql, values)| self.prepare(sql).bind(&values))
                .collect::<Result<Vec<D1PreparedStatement>, _>>()
                .map_err(failed(operation))?;
            let results = self
                .database
                .batch(prepared)
                .await
                .map_err(failed(operation))?;
            for result in &results {
                self.meter(result, operation)?;
            }
            Ok(results)
        }
        .into_send()
    }

    /// The number of rows the batch's statement at `index` changed.
    fn changed(results: &[D1Result], index: usize, operation: &'static str) -> StoreResult<usize> {
        Ok(results
            .get(index)
            .ok_or(StoreError)?
            .meta()
            .map_err(failed(operation))?
            .and_then(|meta| meta.changes)
            .unwrap_or(0))
    }

    /// Runs a query and returns its first row. `first` reports no metadata, so a metered store
    /// reads the whole result, which costs the same rows.
    fn first<'a, T: DeserializeOwned + 'a>(
        &'a self,
        operation: &'static str,
        sql: &'static str,
        values: Vec<JsValue>,
    ) -> impl Future<Output = StoreResult<Option<T>>> + Send + 'a {
        async move {
            let statement = self.prepare(sql).bind(&values).map_err(failed(operation))?;
            if self.meter.is_none() {
                return statement.first::<T>(None).await.map_err(failed(operation));
            }
            let result = statement.all().await.map_err(failed(operation))?;
            self.meter(&result, operation)?;
            Ok(result
                .results::<T>()
                .map_err(failed(operation))?
                .into_iter()
                .next())
        }
        .into_send()
    }

    /// How `window` stands, read only once its statement has stored nothing. `counted` answers the
    /// row that has to leave, from the window's start (`?1`) and how many newer rows to skip (`?2`).
    async fn full(
        &self,
        window: &Window,
        counted: &'static str,
        values: Vec<JsValue>,
    ) -> StoreResult<Option<Full>> {
        let mut bound = vec![
            time(window.since()),
            JsValue::from(window.max().saturating_sub(1)),
        ];
        bound.extend(values);
        let row: Option<CreatedRow> = self.first("full_window", counted, bound).await?;
        Ok(row.map(|row| window.full(Some(Timestamp::from_unix_ms(row.created_at)))))
    }
}

#[derive(Deserialize)]
struct CreatedRow {
    created_at: i64,
}

/// When the `?2`th row before the newest that match since `?1` was made, which is the one whose
/// leaving makes room in a full window. What it matches starts at `?3`.
macro_rules! counted {
    ($table:literal, $matches:literal) => {
        concat!(
            "SELECT created_at FROM ",
            $table,
            " WHERE ",
            $matches,
            " AND created_at >= ?1 ORDER BY created_at DESC LIMIT 1 OFFSET ?2"
        )
    };
}
use counted;

/// The refusal of a statement that stored nothing. Without a full window, a row left `checked`
/// since, so trying again at once may work.
fn refusal<T, const N: usize>(refused: [Option<Full>; N], checked: &Window) -> Admission<T> {
    Admission::Refused(Full::longest(refused).unwrap_or_else(|| checked.full(None)))
}
