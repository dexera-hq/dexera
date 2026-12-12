//! Extra chart history is fixed at the replay start. Never ask the venue for the
//! containing candle: even in the past its wick and volume could give away the exit.
use super::{HOUR, MIN, ReplayQuery};
use crate::{
    AppState,
    clock::Timestamp,
    error::ApiError,
    market::{Candle, Interval},
};
use serde::Serialize;
use utoipa::ToSchema;

const LOOKBACK: u32 = 96;

#[derive(Serialize, ToSchema)]
pub struct ReplayChart {
    pub interval: Interval,
    /// Contiguous UTC buckets. Only the final bucket may be partial, through start_ms.
    #[schema(max_items = 97)]
    pub candles: Vec<Candle>,
}

pub(super) async fn context(
    state: &AppState,
    query: &ReplayQuery,
    interval: Interval,
    minutes: &[Candle],
    demo: bool,
) -> Result<Option<ReplayChart>, ApiError> {
    let start = query.start_ms;
    let boundary = interval.open_of(start);
    let hour = Interval::OneHour.open_of(start).max(boundary);
    let mut candles = history(state, query, interval, boundary, LOOKBACK, demo).await?;
    if candles.is_empty() {
        return Ok(None);
    }
    // A day can already contain 23 completed hours. Reuse the pinned minute window
    // for the last fraction of an hour. Neither read touches the replay's future.
    let count = ((hour - boundary) / HOUR) as u32;
    let hours = if count == 0 {
        vec![]
    } else {
        history(state, query, Interval::OneHour, hour, count, demo).await?
    };
    let tail = &minutes[minutes.partition_point(|c| c.time_ms.unix_ms() < hour)..];
    if hours.len() != count as usize || !complete_minutes(tail, hour, start) {
        return Ok(None);
    }
    if let Some(partial) = combine(hours.iter().chain(tail).copied()) {
        candles.push(partial);
    }
    Ok(Some(ReplayChart { interval, candles }))
}

/// Only the uninterrupted suffix ending exactly at the boundary is useful.
/// A delisted market can return rows from much earlier than the requested window.
async fn history(
    state: &AppState,
    query: &ReplayQuery,
    interval: Interval,
    end: i64,
    limit: u32,
    demo: bool,
) -> Result<Vec<Candle>, ApiError> {
    let width = interval.millis();
    let limit = (end / width).min(i64::from(limit)) as u32;
    if limit == 0 {
        return Ok(vec![]);
    }
    if demo {
        // Local wallet fixtures only. Fold one bucket at a time to bound memory.
        return (1..=i64::from(limit))
            .rev()
            .map(|back| {
                let open = end - back * width;
                crate::mock::venue::replay_window(&query.instrument, open, open + width)
                    .and_then(|(minutes, _)| combine(minutes.into_iter()))
                    .ok_or(ApiError::UnknownInstrument)
            })
            .collect();
    }
    let mut candles = state
        .market()?
        .candles(
            &query.instrument,
            interval,
            Some(Timestamp::from_unix_ms(end)),
            limit,
        )
        .await?
        .ok_or(ApiError::UnknownInstrument)?;
    contiguous_suffix(&mut candles, end, width);
    Ok(candles)
}

fn contiguous_suffix(candles: &mut Vec<Candle>, end: i64, width: i64) {
    let mut next = end;
    let mut offset = candles.len();
    while offset > 0 && candles[offset - 1].time_ms.unix_ms() == next - width {
        offset -= 1;
        next -= width;
    }
    candles.drain(..offset);
}

fn complete_minutes(bars: &[Candle], start: i64, end: i64) -> bool {
    end - start == bars.len() as i64 * MIN
        && bars
            .iter()
            .enumerate()
            .all(|(i, b)| b.time_ms.unix_ms() == start + i as i64 * MIN)
}

fn combine(bars: impl Iterator<Item = Candle>) -> Option<Candle> {
    bars.reduce(|mut bar, next| {
        bar.high = bar.high.max(next.high);
        bar.low = bar.low.min(next.low);
        bar.close = next.close;
        bar.volume += next.volume;
        bar
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_gap_ends_older_history_and_a_missing_minute_cannot_form_a_partial_bar() {
        let bar = |at| Candle {
            time_ms: Timestamp::from_unix_ms(at),
            open: 5.0,
            high: 7.0,
            low: 3.0,
            close: 6.0,
            volume: 1.0,
        };
        let mut hours = vec![bar(0), bar(2 * HOUR), bar(3 * HOUR)];
        contiguous_suffix(&mut hours, 4 * HOUR, HOUR);
        assert_eq!(hours, vec![bar(2 * HOUR), bar(3 * HOUR)]);
        contiguous_suffix(&mut hours, 3 * HOUR, HOUR);
        assert!(hours.is_empty());
        assert!(!complete_minutes(&[bar(0), bar(2 * MIN)], 0, 3 * MIN));
        assert!(!complete_minutes(&[bar(0), bar(0)], 0, 2 * MIN));
    }
}
