//! The statistics of one market from its candles: returns by calendar month, weekday and UTC
//! hour, the average path of a year and where this year is on it, realized volatility against its
//! own year, correlation with Bitcoin and the year's range. Everything is computed from candles
//! that have closed, in one pass or two over at most a few thousand of them.

use std::collections::BTreeMap;

use super::{
    Correlation, CurvePoint, HourStat, MODEL_VERSION, MarketStats, PeriodStat, PriceRange,
    SeasonalWindow, VolRegime, Volatility,
};
use crate::{
    clock::{CivilDate, DAY, Timestamp},
    intelligence::positioning::round,
    market::{Candle, InstrumentId},
};

/// Daily candles needed before anything is computed: a month.
pub const MIN_DAYS: usize = 30;
/// Weeks of a year's path: 52 of seven days and the last day or two.
pub const WEEKS: usize = 53;
/// The window the outlook reads ahead of today.
pub const AHEAD_WEEKS: usize = 4;
const DAY_MS: i64 = DAY.as_millis() as i64;
const HOUR_MS: i64 = 60 * 60 * 1000;
/// Days a year is annualized over: crypto trades every day.
const YEAR_DAYS: f64 = 365.0;

/// What `compute` reads: daily and hourly candles, oldest first, and Bitcoin's daily ones for
/// correlation (empty for Bitcoin itself).
pub struct Inputs<'a> {
    pub instrument: InstrumentId,
    pub daily: &'a [Candle],
    pub hourly: &'a [Candle],
    pub bitcoin: &'a [Candle],
    pub now: Timestamp,
}

fn date(at: Timestamp) -> CivilDate {
    CivilDate::from_days(at.day())
}

fn is_month_end(day: i64) -> bool {
    date(Timestamp::from_unix_ms((day + 1) * DAY_MS)).day == 1
}

/// The week of the year a day is in, 0 to 52.
fn week_of(day: i64) -> usize {
    let civil = CivilDate::from_days(day);
    let first = CivilDate {
        year: civil.year,
        month: 1,
        day: 1,
    }
    .days();
    usize::try_from((day - first) / 7)
        .unwrap_or(0)
        .min(WEEKS - 1)
}

fn mean(values: &[f64]) -> f64 {
    if values.is_empty() {
        0.0
    } else {
        values.iter().sum::<f64>() / values.len() as f64
    }
}

fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let middle = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    } else {
        sorted[middle]
    }
}

fn deviation(values: &[f64]) -> f64 {
    if values.len() < 2 {
        return 0.0;
    }
    let average = mean(values);
    (values
        .iter()
        .map(|value| (value - average).powi(2))
        .sum::<f64>()
        / (values.len() - 1) as f64)
        .sqrt()
}

fn hit_rate(values: &[f64]) -> u8 {
    if values.is_empty() {
        return 0;
    }
    let up = values.iter().filter(|value| **value > 0.0).count();
    u8::try_from(up * 100 / values.len()).unwrap_or(100)
}

/// Percent from a ratio's logarithm.
fn percent(log: f64) -> f64 {
    round((log.exp() - 1.0) * 100.0)
}

fn period(returns: &[f64]) -> PeriodStat {
    let simple: Vec<f64> = returns.iter().map(|log| log.exp() - 1.0).collect();
    PeriodStat {
        mean_pct: round(mean(&simple) * 100.0),
        median_pct: round(median(&simple) * 100.0),
        hit_rate: hit_rate(returns),
        samples: u32::try_from(returns.len()).unwrap_or(u32::MAX),
        best_pct: round(simple.iter().copied().fold(f64::NAN, f64::max) * 100.0),
        worst_pct: round(simple.iter().copied().fold(f64::NAN, f64::min) * 100.0),
    }
}

/// Daily log returns of consecutive closed candles, by day.
fn daily_returns(closed: &[Candle]) -> BTreeMap<i64, f64> {
    closed
        .windows(2)
        .filter(|pair| pair[1].time_ms.unix_ms() - pair[0].time_ms.unix_ms() == DAY_MS)
        .filter(|pair| pair[0].close > 0.0 && pair[1].close > 0.0)
        .map(|pair| (pair[1].time_ms.day(), (pair[1].close / pair[0].close).ln()))
        .collect()
}

fn correlation(left: &[f64], right: &[f64]) -> Option<(f64, f64)> {
    if left.len() < 10 || left.len() != right.len() {
        return None;
    }
    let (left_mean, right_mean) = (mean(left), mean(right));
    let mut covariance = 0.0;
    let (mut left_var, mut right_var) = (0.0, 0.0);
    for (a, b) in left.iter().zip(right) {
        covariance += (a - left_mean) * (b - right_mean);
        left_var += (a - left_mean).powi(2);
        right_var += (b - right_mean).powi(2);
    }
    if left_var <= 0.0 || right_var <= 0.0 {
        return None;
    }
    Some((
        covariance / (left_var.sqrt() * right_var.sqrt()),
        covariance / right_var,
    ))
}

/// A market's statistics, or None with fewer than `MIN_DAYS` closed daily candles.
pub fn compute(inputs: &Inputs<'_>) -> Option<MarketStats> {
    let now = inputs.now;
    let closed: Vec<Candle> = inputs
        .daily
        .iter()
        .filter(|candle| candle.time_ms.unix_ms() + DAY_MS <= now.unix_ms())
        .copied()
        .collect();
    if closed.len() < MIN_DAYS {
        return None;
    }
    let last_close = inputs.daily.last()?.close;
    let returns = daily_returns(&closed);

    // Calendar months, from one month's last close to the next's.
    let month_ends: Vec<((i64, i64), f64)> = closed
        .iter()
        .filter(|candle| is_month_end(candle.time_ms.day()))
        .map(|candle| {
            let day = date(candle.time_ms);
            ((day.year, day.month), candle.close)
        })
        .collect();
    let mut by_month: Vec<Vec<f64>> = vec![Vec::new(); 12];
    for pair in month_ends.windows(2) {
        let ((year, month), before) = pair[0];
        let ((next_year, next_month), after) = pair[1];
        let follows = (next_year, next_month)
            == if month == 12 {
                (year + 1, 1)
            } else {
                (year, month + 1)
            };
        if follows && before > 0.0 {
            by_month[usize::try_from(next_month - 1).unwrap_or(0)].push((after / before).ln());
        }
    }
    let today = date(now);
    let previous_month_end = |year: i64, month: i64| {
        month_ends
            .iter()
            .find(|((y, m), _)| (*y, *m) == (year, month))
            .map(|(_, close)| *close)
    };
    let (last_year, last_month) = if today.month == 1 {
        (today.year - 1, 12)
    } else {
        (today.year, today.month - 1)
    };
    let month_to_date_pct =
        previous_month_end(last_year, last_month).map(|close| percent((last_close / close).ln()));
    let year_to_date_pct =
        previous_month_end(today.year - 1, 12).map(|close| percent((last_close / close).ln()));

    // Weekdays and the year's weeks.
    let mut by_weekday: Vec<Vec<f64>> = vec![Vec::new(); 7];
    let mut weeks: BTreeMap<(i64, usize), (f64, u32)> = BTreeMap::new();
    for (day, log) in &returns {
        by_weekday[CivilDate::from_days(*day).weekday()].push(*log);
        let entry = weeks
            .entry((CivilDate::from_days(*day).year, week_of(*day)))
            .or_insert((0.0, 0));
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
            samples: u32::try_from(values.len()).unwrap_or(0),
        });
    }
    let this_week = week_of(now.day());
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
        mean_pct: round(
            (mean(
                &windows
                    .iter()
                    .map(|log| log.exp() - 1.0)
                    .collect::<Vec<_>>(),
            )) * 100.0,
        ),
        hit_rate: hit_rate(&windows),
        years: u32::try_from(windows.len()).unwrap_or(0),
    };

    // Hours of the day, UTC, from closed hourly candles.
    let mut by_hour: Vec<Vec<f64>> = vec![Vec::new(); 24];
    for candle in inputs
        .hourly
        .iter()
        .filter(|candle| candle.time_ms.unix_ms() + HOUR_MS <= now.unix_ms())
        .filter(|candle| candle.open > 0.0 && candle.close > 0.0)
    {
        let hour =
            usize::try_from(candle.time_ms.unix_ms().rem_euclid(DAY_MS) / HOUR_MS).unwrap_or(0);
        by_hour[hour].push((candle.close / candle.open).ln());
    }
    let hours = by_hour
        .iter()
        .map(|values| HourStat {
            mean_pct: round(mean(values) * 100.0 * 100.0) / 100.0,
            hit_rate: hit_rate(values),
            mean_abs_pct: round(
                mean(&values.iter().map(|value| value.abs()).collect::<Vec<_>>()) * 10_000.0,
            ) / 100.0,
            samples: u32::try_from(values.len()).unwrap_or(0),
        })
        .collect();

    // Realized volatility, and where the month's sits in its year.
    let logs: Vec<f64> = returns.values().copied().collect();
    let annualized = |window: &[f64]| round(deviation(window) * YEAR_DAYS.sqrt() * 100.0);
    let tail = |count: usize| &logs[logs.len().saturating_sub(count)..];
    let volatility = (logs.len() >= 30).then(|| {
        let current = deviation(tail(30));
        let start = logs.len().saturating_sub(365).max(30);
        let rolling: Vec<f64> = (start..=logs.len())
            .map(|end| deviation(&logs[end - 30..end]))
            .collect();
        let below = rolling.iter().filter(|value| **value <= current).count();
        let percentile = u8::try_from(below * 100 / rolling.len().max(1)).unwrap_or(100);
        Volatility {
            d7_pct: annualized(tail(7)),
            d30_pct: annualized(tail(30)),
            d90_pct: annualized(tail(90)),
            percentile,
            regime: VolRegime::of(percentile),
        }
    });

    // Correlation with Bitcoin over the days both have.
    let bitcoin = {
        let closed: Vec<Candle> = inputs
            .bitcoin
            .iter()
            .filter(|candle| candle.time_ms.unix_ms() + DAY_MS <= now.unix_ms())
            .copied()
            .collect();
        daily_returns(&closed)
    };
    let correlation = (!bitcoin.is_empty())
        .then(|| {
            let pairs: Vec<(f64, f64)> = returns
                .iter()
                .filter_map(|(day, log)| bitcoin.get(day).map(|btc| (*log, *btc)))
                .collect();
            let window = |count: usize| {
                let pairs = &pairs[pairs.len().saturating_sub(count)..];
                let (left, right): (Vec<f64>, Vec<f64>) = pairs.iter().copied().unzip();
                correlation(&left, &right)
            };
            let (d90, beta) = window(90)?;
            let (d30, _) = window(30)?;
            Some(Correlation {
                d30: round(d30),
                d90: round(d90),
                beta_90d: round(beta),
            })
        })
        .flatten();

    // The last year's range.
    let year_ago = now.unix_ms() - 365 * DAY_MS;
    let recent = inputs
        .daily
        .iter()
        .filter(|candle| candle.time_ms.unix_ms() >= year_ago);
    let (high, low) = recent.fold((f64::MIN, f64::MAX), |(high, low), candle| {
        (high.max(candle.high), low.min(candle.low))
    });
    let range = (high > 0.0 && low > 0.0 && low <= high).then(|| PriceRange {
        high_52w: high,
        low_52w: low,
        from_high_pct: round((last_close / high - 1.0) * 100.0),
        from_low_pct: round((last_close / low - 1.0) * 100.0),
    });

    Some(MarketStats {
        instrument: inputs.instrument.clone(),
        model: MODEL_VERSION.to_owned(),
        computed_at_ms: now,
        first_day_ms: closed.first()?.time_ms,
        last_close,
        years: u32::try_from(years.len()).unwrap_or(0),
        months: by_month.iter().map(|values| period(values)).collect(),
        weekdays: by_weekday.iter().map(|values| period(values)).collect(),
        hours,
        curve,
        this_year,
        this_week: u8::try_from(this_week).unwrap_or(0),
        month_to_date_pct,
        year_to_date_pct,
        ahead,
        volatility,
        correlation,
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
                    time_ms: Timestamp::from_unix_ms((start_day + index) * DAY_MS),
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
        let now = Timestamp::from_unix_ms((start + 1_100) * DAY_MS);
        let bitcoin = candles(1_100, start, |index| 100.0 + (index as f64 * 0.7).sin());
        let stats = compute(&Inputs {
            instrument: InstrumentId::parse("SOL-PERP").unwrap(),
            daily: &daily,
            hourly: &[],
            bitcoin: &bitcoin,
            now,
        })
        .unwrap();
        let january = &stats.months[0];
        assert_eq!(january.hit_rate, 100);
        assert!(january.mean_pct > 30.0, "{january:?}");
        assert!(stats.months[5].mean_pct < 0.0);
        assert_eq!(stats.months.len(), 12);
        assert_eq!(stats.weekdays.len(), 7);
        assert_eq!(stats.hours.len(), 24);
        assert_eq!(stats.curve.len(), WEEKS);
        assert!(stats.curve[4].mean_pct > 30.0);
        assert_eq!(stats.years, 4);
        assert!(stats.volatility.is_some());
        assert!(stats.correlation.is_some());
        assert!(stats.range.unwrap().from_high_pct <= 0.0);
    }

    #[test]
    fn too_little_history_computes_nothing() {
        let daily = candles(20, 19_358, |_| 1.0);
        let now = Timestamp::from_unix_ms((19_358 + 21) * DAY_MS);
        assert!(
            compute(&Inputs {
                instrument: InstrumentId::parse("SOL-PERP").unwrap(),
                daily: &daily,
                hourly: &[],
                bitcoin: &[],
                now,
            })
            .is_none()
        );
    }
}
