//! Only public, closed market data is shared across accounts. A replay pins the end and content
//! fingerprint so crossing a minute, eviction, or landing on a different isolate cannot reprice it.
use super::{MIN, ReplayQuery, ReplayRange, WARMUP, floor, ranges};
use crate::{
    AppState,
    clock::Timestamp,
    error::ApiError,
    limits::Action,
    market::{Candle, FundingPoint, InstrumentId, InstrumentKind, Interval},
    store::AccountId,
};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

const CAPACITY: usize = 24;
const TTL: i64 = 10 * 60_000;

pub(super) struct History {
    pub bars: Vec<Candle>,
    pub rates: Vec<FundingPoint>,
    pub ranges: Vec<ReplayRange>,
    pub version: String,
}

struct Entry {
    demo: bool,
    market: InstrumentId,
    start: i64,
    end: i64,
    read_at: i64,
    history: Arc<History>,
}
#[derive(Default)]
pub(crate) struct ReplayCache(Mutex<VecDeque<Entry>>);

impl ReplayCache {
    pub(super) async fn read(
        &self,
        state: &AppState,
        owner: AccountId,
        q: &ReplayQuery,
        end: i64,
        now: i64,
        demo: bool,
    ) -> Result<Arc<History>, ApiError> {
        let start = q.start_ms - WARMUP * MIN;
        if let Some(entry) = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .iter()
            .find(|e| {
                e.demo == demo
                    && e.market == q.instrument
                    && e.start == start
                    && e.end == end
                    && now - e.read_at < TTL
            })
        {
            return Ok(entry.history.clone());
        }
        state.spend(Action::ReplayWindow, owner, 1)?;
        let count = ((end - start) / MIN) as u32;
        let (bars, rates) = if demo {
            crate::mock::venue::replay_window(&q.instrument, start, end)
                .ok_or(ApiError::UnknownInstrument)?
        } else {
            let market = state.market()?;
            let mut bars = market
                .candles(
                    &q.instrument,
                    Interval::OneMinute,
                    Some(Timestamp::from_unix_ms(end)),
                    count,
                )
                .await?
                .ok_or(ApiError::UnknownInstrument)?;
            // For a delisted instrument the adapter returns its last stored rows before
            // the requested end, even if it left earlier. Offer that observed window by date.
            let latest = bars
                .last()
                .map(|b| b.time_ms.unix_ms() + MIN)
                .unwrap_or(end);
            let observed_end = if latest < start { latest } else { end };
            let observed_start = observed_end - i64::from(count) * MIN;
            bars.retain(|b| {
                (observed_start..observed_end).contains(&b.time_ms.unix_ms())
                    && b.time_ms.unix_ms() == floor(b.time_ms.unix_ms())
            });
            let rates = if q.instrument.kind() == InstrumentKind::Perpetual && !bars.is_empty() {
                market
                    .funding_history(
                        &q.instrument,
                        Timestamp::from_unix_ms(observed_start),
                        Timestamp::from_unix_ms(observed_end),
                    )
                    .await?
                    .filter(|page| page.invalid == 0)
                    .map(|page| page.points)
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            (bars, rates)
        };
        let mut hash = Sha256::new();
        hash.update(b"manual-replay-v2");
        hash.update([u8::from(demo)]);
        hash.update(q.instrument.as_str());
        hash.update(start.to_le_bytes());
        hash.update(end.to_le_bytes());
        for b in &bars {
            hash.update(b.time_ms.unix_ms().to_le_bytes());
            for n in [b.open, b.high, b.low, b.close, b.volume] {
                hash.update(n.to_le_bytes());
            }
        }
        for p in &rates {
            hash.update(p.time_ms.unix_ms().to_le_bytes());
            hash.update(p.rate.to_le_bytes());
        }
        let spans = ranges(&bars, &rates, q.instrument.kind());
        let history = Arc::new(History {
            bars,
            rates,
            ranges: spans,
            version: hex::encode(hash.finalize()),
        });
        let mut cache = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if cache.len() >= CAPACITY {
            cache.pop_front();
        }
        cache.push_back(Entry {
            demo,
            market: q.instrument.clone(),
            start,
            end,
            read_at: now,
            history: history.clone(),
        });
        Ok(history)
    }
}
