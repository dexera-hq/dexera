//! The statistics of one market from its candles: returns by calendar month, weekday and UTC
//! hour, the average path of a year and where this year is on it, realized volatility against its
//! own year and the year's range. Everything is computed from candles
//! that have closed, in one pass or two over at most a few thousand of them.

use std::collections::BTreeMap;

use super::{
    CurvePoint, HOURS, HourStat, MODEL_VERSION, MONTHS, MarketStats, PeriodStat, PriceRange,
    SeasonalWindow, VolRegime, Volatility, WEEKDAYS,
};
use crate::{
    clock::{CivilDate, DAY, HOUR, Timestamp, days},
    intelligence::numbers::{Spread, count, mean, median, percentile_rank, round2, std_dev},
    market::{Candle, InstrumentId},
};

/// Daily candles needed before anything is computed: a month.
pub const MIN_DAYS: usize = 30;
/// Weeks of a year's path: 52 of seven days and the last day or two.
pub const WEEKS: usize = 53;
/// The window the outlook reads ahead of today.
pub const AHEAD_WEEKS: usize = 4;
/// Days a year is annualized over, and the range looks back over: crypto trades every day.
const YEAR_DAYS: u64 = 365;
/// Daily returns realized volatility is measured over, and the window its percentile ranks.
const VOLATILITY_DAYS: usize = 30;

/// What `compute` reads: daily and hourly candles, oldest first.
pub struct Inputs<'a> {
    pub instrument: InstrumentId,
    pub daily: &'a [Candle],
    pub hourly: &'a [Candle],
    pub now: Timestamp,
}

/// The week of the year a date is in, 0 to 52.
fn week_of(date: CivilDate) -> usize {
    usize::try_from((date.days() - date.first_of_year().days()) / 7)
        .unwrap_or(0)
        .min(WEEKS - 1)
}

/// How many of `values` are gains.
fn ups(values: &[f64]) -> u32 {
    count(values.iter().filter(|value| **value > 0.0).count())
}

/// Share of `values` that are gains, 0 to 100.
fn hit_rate(values: &[f64]) -> u8 {
    if values.is_empty() {
        return 0;
    }
    u8::try_from(ups(values) as usize * 100 / values.len()).unwrap_or(100)
}

/// Percent from a ratio's logarithm.
fn percent(log: f64) -> f64 {
    round2((log.exp() - 1.0) * 100.0)
}

fn period(returns: &[f64]) -> PeriodStat {
    let simple: Vec<f64> = returns.iter().map(|log| log.exp() - 1.0).collect();
    PeriodStat {
        mean_pct: round2(mean(&simple) * 100.0),
        median_pct: round2(median(&simple) * 100.0),
        hit_rate: hit_rate(returns),
        ups: ups(returns),
        samples: count(returns.len()),
        best_pct: round2(simple.iter().copied().fold(f64::NAN, f64::max) * 100.0),
        worst_pct: round2(simple.iter().copied().fold(f64::NAN, f64::min) * 100.0),
    }
}

/// Daily log returns of consecutive closed candles, by date.
fn daily_returns(closed: &[Candle]) -> BTreeMap<CivilDate, f64> {
    closed
        .windows(2)
        .filter(|pair| pair[0].time_ms + DAY == pair[1].time_ms)
        .filter(|pair| pair[0].close > 0.0 && pair[1].close > 0.0)
        .map(|pair| (pair[1].time_ms.date(), (pair[1].close / pair[0].close).ln()))
        .collect()
}

/// Whether the candle opening at `open` has closed by `now`.
fn has_closed(open: Timestamp, length: std::time::Duration, now: Timestamp) -> bool {
    open + length <= now
}

/// A market's statistics, or None with fewer than `MIN_DAYS` closed daily candles.
pub fn compute(inputs: &Inputs<'_>) -> Option<MarketStats> {
    let now = inputs.now;
    let closed: Vec<Candle> = inputs
        .daily
        .iter()
        .filter(|candle| has_closed(candle.time_ms, DAY, now))
        .copied()
        .collect();
    if closed.len() < MIN_DAYS {
        return None;
    }
    let last_close = inputs.daily.last()?.close;
    let returns = daily_returns(&closed);

    // Calendar months, from one month's last close to the next's.
    // Each month's last close, by the month's first day.
    let month_ends: Vec<(CivilDate, f64)> = closed
        .iter()
        .map(|candle| (candle.time_ms.date(), candle.close))
        .filter(|(date, _)| *date == date.last_of_month())
        .map(|(date, close)| (date.first_of_month(), close))
        .collect();
    let mut by_month: [Vec<f64>; MONTHS] = std::array::from_fn(|_| Vec::new());
    for pair in month_ends.windows(2) {
        let (month, before) = pair[0];
        let (next, after) = pair[1];
        if next == month.next_month() && before > 0.0 {
            by_month[next.month_index()].push((after / before).ln());
        }
    }
    let today = now.date();
    let close_of = |month: CivilDate| {
        month_ends
            .iter()
            .find(|(end, _)| *end == month)
            .map(|(_, close)| *close)
    };
    let since = |close: f64| percent((last_close / close).ln());
    let month_to_date_pct = close_of(today.first_of_month().previous_month()).map(since);
    let year_to_date_pct = close_of(today.first_of_year().previous_month()).map(since);

    // Weekdays and the year's weeks.
    let mut by_weekday: [Vec<f64>; WEEKDAYS] = std::array::from_fn(|_| Vec::new());
    let mut weeks: BTreeMap<(i64, usize), (f64, u32)> = BTreeMap::new();
    for (date, log) in &returns {
        by_weekday[date.weekday().index()].push(*log);
        let entry = weeks.entry((date.year, week_of(*date))).or_insert((0.0, 0));
        entry.0 += log;
        entry.1 += 1;
    }
    // A week counts for a year when most of its days were read.
    let full = |week: usize, days: u32| days >= if week == WEEKS - 1 { 1 } else { 5 };
    let mut week_means = Vec::with_capacity(WEEKS);
    let mut curve = Vec::with_capacity(WEEKS);
    let mut cumulative = 0.0;
    for week in 0..WEEKS {
        let values: Vec<f64> = weeks
            .iter()
            .filter(|((year, w), (_, days))| *w == week && *year < today.year && full(week, *days))
            .map(|(_, (sum, _))| *sum)
            .collect();
        let average = mean(&values);
        week_means.push(average);
        cumulative += average;
        curve.push(CurvePoint {
            week: u8::try_from(week).unwrap_or(0),
            mean_pct: percent(cumulative),
            samples: count(values.len()),
        });
    }
    let this_week = week_of(today);
    let mut this_year = Vec::with_capacity(this_week + 1);
    let mut cumulative = 0.0;
    for week in 0..=this_week {
        cumulative += weeks.get(&(today.year, week)).map_or(0.0, |(sum, _)| *sum);
        this_year.push(percent(cumulative));
    }
    let ahead_end = (this_week + AHEAD_WEEKS).min(WEEKS);
    let years: Vec<i64> = {
        let mut years: Vec<i64> = weeks.keys().map(|(year, _)| *year).collect();
        years.dedup();
        years
    };
    let windows: Vec<f64> = years
        .iter()
        .filter(|year| **year < today.year)
        .filter_map(|year| {
            (this_week..ahead_end)
                .map(|week| {
                    weeks
                        .get(&(*year, week))
                        .filter(|(_, days)| full(week, *days))
                        .map(|(sum, _)| *sum)
                })
                .sum::<Option<f64>>()
        })
        .collect();
    let ahead = SeasonalWindow {
        weeks: u8::try_from(ahead_end - this_week).unwrap_or(0),
        mean_pct: round2(
            mean(
                &windows
                    .iter()
                    .map(|log| log.exp() - 1.0)
                    .collect::<Vec<_>>(),
            ) * 100.0,
        ),
        hit_rate: hit_rate(&windows),
        ups: ups(&windows),
        years: count(windows.len()),
    };

    // Hours of the day, UTC, from closed hourly candles.
    let mut by_hour: [Vec<f64>; HOURS] = std::array::from_fn(|_| Vec::new());
    for candle in inputs
        .hourly
        .iter()
        .filter(|candle| has_closed(candle.time_ms, HOUR, now))
        .filter(|candle| candle.open > 0.0 && candle.close > 0.0)
    {
        by_hour[candle.time_ms.hour()].push((candle.close / candle.open).ln());
    }
    // Hours move little: four decimals.
    let hours = by_hour.each_ref().map(|values| HourStat {
        mean_pct: round2(mean(values) * 10_000.0) / 100.0,
        hit_rate: hit_rate(values),
        ups: ups(values),
        mean_abs_pct: round2(
            mean(&values.iter().map(|value| value.abs()).collect::<Vec<_>>()) * 10_000.0,
        ) / 100.0,
        samples: count(values.len()),
    });

    // Realized volatility, and where the month's sits in its year.
    let logs: Vec<f64> = returns.values().copied().collect();
    let deviation = |window: &[f64]| std_dev(window, Spread::Sample);
    let annualized = |window: &[f64]| round2(deviation(window) * (YEAR_DAYS as f64).sqrt() * 100.0);
    let tail = |count: usize| &logs[logs.len().saturating_sub(count)..];
    let volatility = (logs.len() >= VOLATILITY_DAYS).then(|| {
        let current = deviation(tail(VOLATILITY_DAYS));
        let start = logs
            .len()
            .saturating_sub(YEAR_DAYS as usize)
            .max(VOLATILITY_DAYS);
        let rolling: Vec<f64> = (start..=logs.len())
            .map(|end| deviation(&logs[end - VOLATILITY_DAYS..end]))
            .collect();
        let percentile = percentile_rank(&rolling, &current);
        Volatility {
            d7_pct: annualized(tail(7)),
            d30_pct: annualized(tail(VOLATILITY_DAYS)),
            d90_pct: annualized(tail(90)),
            percentile,
            regime: VolRegime::of(percentile),
        }
    });

    // The last year's range.
    let year_ago = now - days(YEAR_DAYS);
    let recent = inputs
        .daily
        .iter()
        .filter(|candle| candle.time_ms >= year_ago);
    let (high, low) = recent.fold((f64::MIN, f64::MAX), |(high, low), candle| {
        (high.max(candle.high), low.min(candle.low))
    });
    let range = (high > 0.0 && low > 0.0 && low <= high).then(|| PriceRange {
        high_52w: high,
        low_52w: low,
        from_high_pct: round2((last_close / high - 1.0) * 100.0),
        from_low_pct: round2((last_close / low - 1.0) * 100.0),
    });

    Some(MarketStats {
        instrument: inputs.instrument.clone(),
        model: MODEL_VERSION.to_owned(),
        computed_at_ms: now,
        first_day_ms: closed.first()?.time_ms,
        last_close,
        years: count(years.len()),
        months: by_month.each_ref().map(|values| period(values)),
        weekdays: by_weekday.each_ref().map(|values| period(values)),
        hours,
        curve,
        this_year,
        this_week: u8::try_from(this_week).unwrap_or(0),
        month_to_date_pct,
        year_to_date_pct,
        ahead,
        volatility,
        range,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candles(days: i64, start_day: i64, price: impl Fn(i64) -> f64) -> Vec<Candle> {
        (0..days)
            .map(|index| {
                let close = price(index);
                Candle {
                    time_ms: CivilDate::from_days(start_day + index).midnight(),
                    open: close,
                    high: close * 1.01,
                    low: close * 0.99,
                    close,
                    volume: 1.0,
                }
            })
            .collect()
    }

    #[test]
    fn a_market_that_rises_every_january_shows_it() {
        // 2023-01-01 is day 19358. Prices rise 1% a day in January and drift down otherwise.
        let start = 19_358;
        let daily = candles(1_100, start, |index| {
            let mut price = 100.0f64;
            for day in 1..=index {
                let civil = CivilDate::from_days(start + day);
                price *= if civil.month == 1 { 1.01 } else { 0.999 };
            }
            price
        });
        let now = CivilDate::from_days(start + 1_100).midnight();
        let stats = compute(&Inputs {
            instrument: InstrumentId::parse("SOL-PERP").unwrap(),
            daily: &daily,
            hourly: &[],
            now,
        })
        .unwrap();
        let january = &stats.months[0];
        assert_eq!(january.hit_rate, 100);
        assert!(january.mean_pct > 30.0, "{january:?}");
        assert!(stats.months[5].mean_pct < 0.0);
        assert_eq!(stats.curve.len(), WEEKS);
        assert!(stats.curve[4].mean_pct > 30.0);
        assert_eq!(stats.years, 4);
        assert!(stats.volatility.is_some());
        assert!(stats.range.unwrap().from_high_pct <= 0.0);
    }

    #[test]
    fn too_little_history_computes_nothing() {
        let daily = candles(20, 19_358, |_| 1.0);
        let now = CivilDate::from_days(19_358 + 21).midnight();
        assert!(
            compute(&Inputs {
                instrument: InstrumentId::parse("SOL-PERP").unwrap(),
                daily: &daily,
                hourly: &[],
                now,
            })
            .is_none()
        );
    }
}
