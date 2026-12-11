//! Stored market data, in its own D1 database.

use async_trait::async_trait;
use serde::Deserialize;

use super::{D1Store, failed, number, optional_time, stored, text, time};
use crate::{
    clock::Timestamp,
    market::{
        Candle, Instrument, InstrumentId, InstrumentKind, Interval,
        history::{DueCopy, HistoryMode, MarketState, MarketStore, StoredInstrument, SyncRecord},
    },
    sql,
    store::{CatalogVersion, StoreError, StoreResult},
};

/// A stored market; the kind is its wire name.
#[derive(Deserialize)]
struct MarketInstrumentRow {
    id: String,
    coin: String,
    base: String,
    name: String,
    quote: String,
    kind: String,
    price_decimals: u8,
    venue: String,
    position: u32,
    listed: i64,
    listed_at: i64,
    low_volume_since: Option<i64>,
    delisted_at: Option<i64>,
}

impl MarketInstrumentRow {
    fn into_record(self) -> StoreResult<StoredInstrument> {
        Ok(StoredInstrument {
            instrument: Instrument {
                id: stored(&self.id, InstrumentId::parse)?,
                base: self.base,
                name: self.name,
                quote: self.quote,
                kind: stored(&self.kind, InstrumentKind::parse)?,
                price_decimals: self.price_decimals,
                venue: self.venue,
            },
            coin: self.coin,
            position: self.position,
            listed: self.listed != 0,
            listed_at: Timestamp::from_unix_ms(self.listed_at),
            low_volume_since: self.low_volume_since.map(Timestamp::from_unix_ms),
            delisted_at: self.delisted_at.map(Timestamp::from_unix_ms),
        })
    }
}

#[derive(Deserialize)]
struct CandleRow {
    time_ms: i64,
    open: f64,
    high: f64,
    low: f64,
    close: f64,
    volume: f64,
}

#[derive(Deserialize)]
struct MarketStateRow {
    catalog: i64,
    complete: Option<String>,
}

#[derive(Deserialize)]
struct DueSyncRow {
    synced_at: i64,
    #[serde(flatten)]
    instrument: MarketInstrumentRow,
}

#[derive(Deserialize)]
struct SyncRow {
    instrument: String,
    interval: String,
    synced_at: i64,
}

const SAVE_INSTRUMENT: &str = concat!(
    "INSERT INTO market_instruments (",
    sql::instrument_columns!(),
    ") VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) \
     ON CONFLICT (id) DO UPDATE SET coin = excluded.coin, base = excluded.base, \
       name = excluded.name, quote = excluded.quote, kind = excluded.kind, \
       price_decimals = excluded.price_decimals, venue = excluded.venue, \
       position = excluded.position, listed = excluded.listed, listed_at = excluded.listed_at, \
       low_volume_since = excluded.low_volume_since, delisted_at = excluded.delisted_at"
);

/// Inserts the candles of `?3`, a JSON array of `[time_ms, open, high, low, close, volume]`, in
/// one statement however many there are.
const SAVE_CANDLES: &str = "INSERT INTO market_candles \
       (instrument, interval, time_ms, open, high, low, close, volume) \
     SELECT ?1, ?2, json_extract(value, '$[0]'), json_extract(value, '$[1]'), \
       json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), \
       json_extract(value, '$[5]') \
     FROM json_each(?3) WHERE true \
     ON CONFLICT (instrument, interval, time_ms) DO UPDATE SET open = excluded.open, \
       high = excluded.high, low = excluded.low, close = excluded.close, volume = excluded.volume";

const SAVE_SYNC: &str = "INSERT INTO market_syncs (instrument, interval, synced_at) \
     VALUES (?1, ?2, ?3) \
     ON CONFLICT (instrument, interval) DO UPDATE SET synced_at = excluded.synced_at";

/// Pauses the sync records of delisted markets and resumes those listed again, of the markets in
/// `?1`, a JSON array of `[id, listed]`.
const PAUSE_SYNCS: &str = "UPDATE market_syncs \
     SET paused = NOT json_extract(market.value, '$[1]') \
     FROM json_each(?1) AS market \
     WHERE instrument = json_extract(market.value, '$[0]') \
       AND paused = json_extract(market.value, '$[1]')";

/// At most `?3` expired candles of interval `?1`. The instrument list lets each market's part be
/// found by the primary key rather than by reading the whole table, and the table has no rowid,
/// so the chunk is chosen by its key.
const DELETE_CANDLES: &str = "DELETE FROM market_candles \
     WHERE (instrument, interval, time_ms) IN (SELECT instrument, interval, time_ms \
       FROM market_candles WHERE instrument IN (SELECT id FROM market_instruments) \
       AND interval = ?1 AND time_ms < ?2 LIMIT ?3)";

#[async_trait]
impl MarketStore for D1Store {
    async fn state(&self) -> StoreResult<MarketState> {
        // Migration 0002 stores the row.
        let row = self
            .first::<MarketStateRow>("market_state", sql::MARKET_STATE, Vec::new())
            .await?
            .ok_or(StoreError)?;
        Ok(MarketState {
            catalog: CatalogVersion::from_stored(row.catalog)?,
            complete: row.complete.as_deref().and_then(HistoryMode::parse),
        })
    }

    async fn set_complete(&self, mode: HistoryMode, catalog: CatalogVersion) -> StoreResult<()> {
        self.changes(
            "market_complete",
            "UPDATE market_state SET complete = ?1 WHERE id = 1 AND catalog = ?2",
            vec![text(mode.label()), number(catalog)],
        )
        .await
        .map(drop)
    }

    async fn recheck(&self) -> StoreResult<()> {
        self.changes(
            "market_recheck",
            "UPDATE market_state SET complete = NULL WHERE id = 1",
            Vec::new(),
        )
        .await
        .map(drop)
    }

    async fn due_syncs(
        &self,
        intervals: &[(Interval, Timestamp)],
        limit: u32,
    ) -> StoreResult<Vec<DueCopy>> {
        let statements = intervals
            .iter()
            .map(|(interval, before)| {
                (
                    sql::DUE_SYNCS,
                    vec![text(interval.label()), time(*before), number(limit)],
                )
            })
            .collect();
        let results = self.batch("market_due_syncs", statements).await?;
        let mut due = Vec::new();
        for ((interval, _), rows) in intervals.iter().zip(results) {
            for row in rows
                .results::<DueSyncRow>()
                .map_err(failed("market_due_syncs"))?
            {
                due.push(DueCopy {
                    synced_at: Some(Timestamp::from_unix_ms(row.synced_at)),
                    record: row.instrument.into_record()?,
                    interval: *interval,
                });
            }
        }
        Ok(due)
    }

    async fn instruments(&self) -> StoreResult<Vec<StoredInstrument>> {
        self.all::<MarketInstrumentRow>("market_instruments", sql::MARKET_INSTRUMENTS, Vec::new())
            .await?
            .into_iter()
            .map(MarketInstrumentRow::into_record)
            .collect()
    }

    async fn instruments_of(&self, ids: &[InstrumentId]) -> StoreResult<Vec<StoredInstrument>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::to_string(&ids.iter().map(InstrumentId::as_str).collect::<Vec<_>>())
            .map_err(|_| StoreError)?;
        self.all::<MarketInstrumentRow>(
            "market_instruments_of",
            sql::MARKET_INSTRUMENTS_OF,
            vec![text(&ids)],
        )
        .await?
        .into_iter()
        .map(MarketInstrumentRow::into_record)
        .collect()
    }

    async fn has_instruments(&self) -> StoreResult<bool> {
        #[derive(Deserialize)]
        struct Row {
            stored: i64,
        }
        let row = self
            .first::<Row>(
                "market_has_instruments",
                sql::MARKET_HAS_INSTRUMENTS,
                Vec::new(),
            )
            .await?
            .ok_or(StoreError)?;
        Ok(row.stored != 0)
    }

    async fn save_instruments(
        &self,
        records: &[StoredInstrument],
        gained: bool,
    ) -> StoreResult<()> {
        if records.is_empty() {
            return Ok(());
        }
        let mut statements: Vec<_> = records
            .iter()
            .map(|record| {
                let instrument = &record.instrument;
                (
                    SAVE_INSTRUMENT,
                    vec![
                        text(instrument.id.as_str()),
                        text(&record.coin),
                        text(&instrument.base),
                        text(&instrument.name),
                        text(&instrument.quote),
                        text(instrument.kind.as_str()),
                        number(instrument.price_decimals),
                        text(&instrument.venue),
                        number(record.position),
                        number(i64::from(record.listed)),
                        time(record.listed_at),
                        optional_time(record.low_volume_since),
                        optional_time(record.delisted_at),
                    ],
                )
            })
            .collect();
        let listed: serde_json::Value = records
            .iter()
            .map(|record| serde_json::json!([record.instrument.id.as_str(), record.listed]))
            .collect();
        statements.push((PAUSE_SYNCS, vec![text(&listed.to_string())]));
        statements.push((
            "UPDATE market_state SET catalog = catalog + 1, \
               complete = CASE WHEN ?1 THEN NULL ELSE complete END \
             WHERE id = 1",
            vec![number(i64::from(gained))],
        ));
        self.batch("save_market_instruments", statements).await?;
        Ok(())
    }

    async fn candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        start: Timestamp,
        end: Timestamp,
        limit: u32,
    ) -> StoreResult<Vec<Candle>> {
        let mut rows = self
            .all::<CandleRow>(
                "market_candles",
                "SELECT time_ms, open, high, low, close, volume FROM market_candles \
                 WHERE instrument = ?1 AND interval = ?2 AND time_ms BETWEEN ?3 AND ?4 \
                 ORDER BY time_ms DESC LIMIT ?5",
                vec![
                    text(id.as_str()),
                    text(interval.label()),
                    time(start),
                    time(end),
                    number(limit),
                ],
            )
            .await?;
        rows.reverse();
        Ok(rows
            .into_iter()
            .map(|row| Candle {
                time_ms: Timestamp::from_unix_ms(row.time_ms),
                open: row.open,
                high: row.high,
                low: row.low,
                close: row.close,
                volume: row.volume,
            })
            .collect())
    }

    async fn syncs(&self) -> StoreResult<Vec<SyncRecord>> {
        self.all::<SyncRow>(
            "market_syncs",
            "SELECT instrument, interval, synced_at FROM market_syncs",
            Vec::new(),
        )
        .await?
        .into_iter()
        .map(|row| {
            Ok(SyncRecord {
                instrument: stored(&row.instrument, InstrumentId::parse)?,
                interval: stored(&row.interval, Interval::parse)?,
                synced_at: Timestamp::from_unix_ms(row.synced_at),
            })
        })
        .collect()
    }

    async fn save_candles(
        &self,
        id: &InstrumentId,
        interval: Interval,
        candles: &[Candle],
        synced_at: Timestamp,
    ) -> StoreResult<()> {
        let pair = || vec![text(id.as_str()), text(interval.label())];
        let mut statements = Vec::new();
        if !candles.is_empty() {
            let rows: Vec<serde_json::Value> = candles
                .iter()
                .map(|candle| {
                    serde_json::json!([
                        candle.time_ms.unix_ms(),
                        candle.open,
                        candle.high,
                        candle.low,
                        candle.close,
                        candle.volume
                    ])
                })
                .collect();
            let mut values = pair();
            values.push(text(&serde_json::Value::Array(rows).to_string()));
            statements.push((SAVE_CANDLES, values));
        }
        let mut values = pair();
        values.push(time(synced_at));
        statements.push((SAVE_SYNC, values));
        self.batch("save_market_candles", statements).await?;
        Ok(())
    }

    async fn delete_candles(
        &self,
        interval: Interval,
        before: Timestamp,
        limit: usize,
    ) -> StoreResult<usize> {
        self.changes(
            "delete_market_candles",
            DELETE_CANDLES,
            vec![
                text(interval.label()),
                time(before),
                number(i64::try_from(limit).unwrap_or(i64::MAX)),
            ],
        )
        .await
    }
}
