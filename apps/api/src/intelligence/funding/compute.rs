//! What a market's hourly rates say: the latest against 7, 30 and 90 days (mean, extremes,
//! percentile and the share of hours longs paid), how long it has been one sign, whether the crowd
//! pays a lot to be long or short, the last week's trend against the month, and whether that trend
//! runs against the price.

use super::{
    CROWDED_LONG_APR, CROWDED_PERCENTILE, CROWDED_SHORT_APR, DIVERGENCE_FUNDING_APR,
    DIVERGENCE_PRICE_PCT, FundingDivergence, FundingSeries, FundingSide, FundingStreak,
    FundingSummary, FundingWindow, LEANING_LONG_APR, LEANING_PERCENTILE, MIN_CROWDING_HOURS,
    MODEL_VERSION, RECENT_DAYS, STEP_MS, WINDOWS, annualized,
};
use crate::{
    clock::Timestamp,
    intelligence::{
        numbers::{count, mean, round2},
        positioning::Crowding,
    },
    market::Candle,
};

/// Where `value` sits among `values`, 0 to 100, ties counted half: a rate that never moves is in
/// the middle of its history, not at its top.
fn mid_rank(values: &[f64], value: f64) -> u8 {
    if values.is_empty() {
        return 50;
    }
    let below = values.iter().filter(|other| **other < value).count();
    let equal = values.iter().filter(|other| **other == value).count();
    u8::try_from((below * 2 + equal) * 50 / values.len()).unwrap_or(100)
}

fn side(rate: f64) -> FundingSide {
    if rate > 0.0 {
        FundingSide::Positive
    } else if rate < 0.0 {
        FundingSide::Negative
    } else {
        FundingSide::Flat
    }
}

/// The price's change over the last seven daily closes, from at least eight daily candles,
/// oldest first.
pub fn week_change(daily: &[Candle]) -> Option<f64> {
    let [.., before, _, _, _, _, _, _, last] = daily else {
        return None;
    };
    (before.close > 0.0 && last.close.is_finite())
        .then(|| round2((last.close / before.close - 1.0) * 100.0))
}

/// The summary of `series` as of `now`, with the week's price change; None without a settlement.
pub fn summarize(
    series: &FundingSeries,
    price_change_7d_pct: Option<f64>,
    now: Timestamp,
) -> Option<FundingSummary> {
    let (latest_ms, latest_rate) = series.latest()?;
    let first_ms = Timestamp::from_unix_ms(series.first_hour()?);
    let latest_apr = annualized(latest_rate);
    let start = series.start_ms.unix_ms();
    let held: Vec<(i64, f64)> = series
        .rates
        .iter()
        .enumerate()
        .filter_map(|(index, rate)| Some((start + index as i64 * STEP_MS, (*rate)?)))
        .collect();
    let windows: Vec<FundingWindow> = WINDOWS
        .iter()
        .filter_map(|days| {
            let from = latest_ms.unix_ms() - (i64::from(*days) * 24 - 1) * STEP_MS;
            let rates: Vec<f64> = held
                .iter()
                .filter(|(hour, _)| *hour >= from)
                .map(|(_, rate)| *rate)
                .collect();
            if rates.is_empty() {
                return None;
            }
            let min = rates.iter().copied().fold(f64::INFINITY, f64::min);
            let max = rates.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let positive = rates.iter().filter(|rate| **rate > 0.0).count();
            Some(FundingWindow {
                days: *days,
                hours: count(rates.len()),
                mean_apr_pct: round2(annualized(mean(&rates))),
                min_apr_pct: round2(annualized(min)),
                max_apr_pct: round2(annualized(max)),
                percentile: mid_rank(&rates, latest_rate),
                positive_share: u8::try_from(positive * 100 / rates.len()).unwrap_or(100),
            })
        })
        .collect();
    let now_side = side(latest_rate);
    let streak = held
        .iter()
        .rev()
        .take_while(|(_, rate)| side(*rate) == now_side)
        .count();
    // The longest window there is: 90 days once the history is full.
    let longest = windows.last()?;
    let crowding = if longest.hours < MIN_CROWDING_HOURS {
        Crowding::Neutral
    } else if latest_apr >= CROWDED_LONG_APR && longest.percentile >= CROWDED_PERCENTILE {
        Crowding::CrowdedLong
    } else if latest_apr >= LEANING_LONG_APR && longest.percentile >= LEANING_PERCENTILE {
        Crowding::Long
    } else if latest_apr <= CROWDED_SHORT_APR && longest.percentile <= 100 - CROWDED_PERCENTILE {
        Crowding::CrowdedShort
    } else if latest_rate < 0.0 && longest.percentile <= 100 - LEANING_PERCENTILE {
        Crowding::Short
    } else {
        Crowding::Neutral
    };
    let mean_of = |days: u16| {
        windows
            .iter()
            .find(|window| window.days == days)
            .map(|window| window.mean_apr_pct)
    };
    let trend = match (mean_of(7), mean_of(30)) {
        (Some(week), Some(month)) => round2(week - month),
        _ => 0.0,
    };
    let divergence = match price_change_7d_pct {
        Some(change) if change >= DIVERGENCE_PRICE_PCT && trend <= -DIVERGENCE_FUNDING_APR => {
            FundingDivergence::PriceUpFundingDown
        }
        Some(change) if change <= -DIVERGENCE_PRICE_PCT && trend >= DIVERGENCE_FUNDING_APR => {
            FundingDivergence::PriceDownFundingUp
        }
        _ => FundingDivergence::None,
    };
    // Each UTC day's mean, the last `RECENT_DAYS` days that have one.
    let mut days: Vec<(i64, f64, usize)> = Vec::new();
    for (hour, rate) in &held {
        let day = hour.div_euclid(24 * STEP_MS);
        match days.last_mut() {
            Some((last, sum, count)) if *last == day => {
                *sum += rate;
                *count += 1;
            }
            _ => days.push((day, *rate, 1)),
        }
    }
    let daily = days[days.len().saturating_sub(RECENT_DAYS)..]
        .iter()
        .map(|(_, sum, count)| round2(annualized(sum / *count as f64)))
        .collect();
    Some(FundingSummary {
        instrument: series.instrument.clone(),
        model: MODEL_VERSION.to_owned(),
        computed_at_ms: now,
        latest_ms,
        latest_rate,
        latest_apr_pct: round2(latest_apr),
        windows,
        streak: FundingStreak {
            side: now_side,
            hours: count(streak),
        },
        crowding,
        trend_apr_pct: trend,
        price_change_7d_pct,
        divergence,
        first_ms,
        daily_apr_pct: daily,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{intelligence::funding::KEPT_HOURS, market::InstrumentId};

    fn series(rates: Vec<Option<f64>>) -> FundingSeries {
        FundingSeries {
            instrument: InstrumentId::parse("BTC-PERP").unwrap(),
            start_ms: Timestamp::from_unix_ms(0),
            rates,
        }
    }

    const BASE: f64 = 0.000_012_5;

    #[test]
    fn a_rate_at_its_baseline_is_neutral_and_its_streak_counts() {
        let summary = summarize(
            &series(vec![Some(BASE); KEPT_HOURS]),
            None,
            Timestamp::from_unix_ms(0),
        )
        .unwrap();
        assert_eq!(summary.crowding, Crowding::Neutral);
        assert_eq!(summary.windows.len(), 3);
        assert_eq!(summary.window(90).unwrap().percentile, 50);
        assert_eq!(summary.window(7).unwrap().hours, 168);
        assert_eq!(summary.latest_apr_pct, 10.95);
        assert_eq!(summary.streak.side, FundingSide::Positive);
        assert_eq!(summary.streak.hours, KEPT_HOURS as u32);
        assert_eq!(summary.trend_apr_pct, 0.0);
        assert_eq!(summary.divergence, FundingDivergence::None);
        assert_eq!(summary.daily_apr_pct, vec![10.95; 30]);
    }

    #[test]
    fn a_spike_reads_crowded_and_a_turn_against_the_price_diverges() {
        let mut rates = vec![Some(BASE); KEPT_HOURS - 1];
        rates.push(Some(0.000_1)); // 87.6% a year
        let crowded = summarize(&series(rates), None, Timestamp::from_unix_ms(0)).unwrap();
        assert_eq!(crowded.crowding, Crowding::CrowdedLong);
        assert_eq!(crowded.window(90).unwrap().percentile, 99);
        assert_eq!(crowded.streak.hours, KEPT_HOURS as u32);

        // Shorts paid all week while the price rose 5%.
        let mut rates = vec![Some(BASE); KEPT_HOURS - 168];
        rates.extend(vec![Some(-0.000_02); 167]);
        rates.push(None);
        rates.push(Some(-0.000_03));
        let turned = summarize(&series(rates), Some(5.0), Timestamp::from_unix_ms(0)).unwrap();
        assert_eq!(turned.streak.side, FundingSide::Negative);
        assert_eq!(turned.streak.hours, 168, "a missing hour does not end it");
        assert!(turned.trend_apr_pct < -DIVERGENCE_FUNDING_APR);
        assert_eq!(turned.divergence, FundingDivergence::PriceUpFundingDown);
        assert_eq!(turned.crowding, Crowding::CrowdedShort);
    }

    #[test]
    fn a_short_history_is_not_read_for_crowding() {
        let summary = summarize(
            &series(vec![Some(0.001); 24]),
            None,
            Timestamp::from_unix_ms(0),
        )
        .unwrap();
        assert_eq!(summary.crowding, Crowding::Neutral);
        assert_eq!(
            summary.windows.len(),
            3,
            "each window holds the day there is"
        );
        assert!(summarize(&series(vec![None; 3]), None, Timestamp::from_unix_ms(0)).is_none());
    }

    #[test]
    fn the_week_change_needs_eight_closes() {
        let candle = |close: f64| Candle {
            time_ms: Timestamp::from_unix_ms(0),
            open: close,
            high: close,
            low: close,
            close,
            volume: 1.0,
        };
        let mut closes: Vec<_> = (0..7).map(|_| candle(100.0)).collect();
        assert_eq!(week_change(&closes), None);
        closes.push(candle(110.0));
        assert_eq!(week_change(&closes), Some(10.0));
    }
}
