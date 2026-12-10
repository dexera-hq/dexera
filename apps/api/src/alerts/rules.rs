//! The rules that decide when an alert fires (ADR 0023): which side of its level a value is on,
//! what moving between sides does under each condition and frequency, and how a run walks an
//! alert's recent minutes and current value so a spike that crossed and came back still fires.
//! Pure functions of an alert and what was read; the job (`job`) reads and writes around them.

use std::iter;

use super::{
    AlertCondition, AlertFrequency, AlertMetric, AlertSide, AlertStatus, REFIRE_INTERVAL,
    store::AlertRecord,
};
use crate::{clock::Timestamp, market::InstrumentId};

/// One value of one market: what an alert watches, and what a run reads once for every alert on
/// it.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct MarketMetric {
    pub instrument: InstrumentId,
    pub metric: AlertMetric,
}

/// The lowest and highest of some values.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ValueRange {
    pub low: f64,
    pub high: f64,
}

impl ValueRange {
    /// One value alone.
    pub const fn point(value: f64) -> Self {
        Self {
            low: value,
            high: value,
        }
    }

    /// The range that takes in both.
    pub fn union(self, other: Self) -> Self {
        Self {
            low: self.low.min(other.low),
            high: self.high.max(other.high),
        }
    }

    /// Whether values over this range may have moved one last seen on `side` of `level` across
    /// it: a level at most the high from below, at least the low from above.
    pub fn reaches(self, side: AlertSide, level: f64) -> bool {
        match side {
            AlertSide::Below => level <= self.high,
            AlertSide::Above => level >= self.low,
        }
    }

    /// How far `value` lies from the nearer end.
    pub fn distance(self, value: f64) -> f64 {
        (self.low - value).abs().min((self.high - value).abs())
    }
}

/// The values of one closed minute.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MinuteRange {
    /// When the minute opened.
    pub open: Timestamp,
    pub range: ValueRange,
}

/// The range of `minutes` that opened at or after `since`, when there are any.
pub fn range_since(minutes: &[MinuteRange], since: Timestamp) -> Option<ValueRange> {
    minutes
        .iter()
        .filter(|minute| minute.open >= since)
        .map(|minute| minute.range)
        .reduce(ValueRange::union)
}

/// What an alert's metric did over the minutes before a run, and what it is now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Reading<'a> {
    /// The current value; none when the market cannot be read.
    pub value: Option<f64>,
    /// The closed minutes before the run, oldest first, when the metric has them (price alone)
    /// and they were read.
    pub minutes: &'a [MinuteRange],
}

impl Reading<'_> {
    /// Every value read, the minutes' and the current one; none without a current value, since
    /// the market could not be read.
    pub fn range(&self) -> Option<ValueRange> {
        let value = self.value?;
        Some(
            self.minutes
                .iter()
                .map(|minute| minute.range)
                .fold(ValueRange::point(value), ValueRange::union),
        )
    }
}

impl AlertSide {
    /// The side of `level` that `value` is on; none when they are equal, since touching a level
    /// does not cross it.
    pub fn of(value: f64, level: f64) -> Option<Self> {
        if value > level {
            Some(Self::Above)
        } else if value < level {
            Some(Self::Below)
        } else {
            None
        }
    }
}

impl AlertCondition {
    /// Whether the alert starts from the side its value is on when it is armed. Greater and
    /// less than start from no side, so a value already past the level fires at once.
    pub fn starts_from_current_side(self) -> bool {
        matches!(self, Self::Crossing | Self::CrossingUp | Self::CrossingDown)
    }

    /// Whether moving from `from` to `to` triggers the alert.
    fn fires(self, from: Option<AlertSide>, to: AlertSide) -> bool {
        match self {
            Self::Crossing => from.is_some_and(|from| from != to),
            Self::CrossingUp => from == Some(AlertSide::Below) && to == AlertSide::Above,
            Self::CrossingDown => from == Some(AlertSide::Above) && to == AlertSide::Below,
            Self::Above => to == AlertSide::Above && from != Some(AlertSide::Above),
            Self::Below => to == AlertSide::Below && from != Some(AlertSide::Below),
        }
    }
}

/// What one evaluation changes about an alert.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Outcome {
    pub side: Option<AlertSide>,
    pub status: AlertStatus,
    /// The value that fired the alert, when it fired.
    pub fired: Option<f64>,
}

/// Evaluates an armed alert against its value at `now`: nothing when nothing changes, so the
/// job writes only when a value changes side or the alert expires. An alert past its
/// expiration expires without firing. While an every-time alert cools down after firing, a move
/// that would fire it again is held back rather than recorded, so it fires once the minute is
/// up if the value is still there.
pub fn evaluate(alert: &AlertRecord, value: Option<f64>, now: Timestamp) -> Option<Outcome> {
    if alert.status != AlertStatus::Active {
        return None;
    }
    if alert.definition.lapsed(now) {
        return Some(Outcome {
            side: alert.side,
            status: AlertStatus::Expired,
            fired: None,
        });
    }
    let value = value?;
    let to = AlertSide::of(value, alert.definition.level).or(alert.side)?;
    if Some(to) == alert.side {
        return None;
    }
    let fired = alert.definition.condition.fires(alert.side, to);
    let cooling = alert.definition.frequency == AlertFrequency::EveryTime
        && alert
            .last_triggered_at
            .is_some_and(|at| now < at + REFIRE_INTERVAL);
    if fired && cooling {
        return None;
    }
    let stops = fired && alert.definition.frequency == AlertFrequency::Once;
    Some(Outcome {
        side: Some(to),
        status: if stops {
            AlertStatus::Triggered
        } else {
            AlertStatus::Active
        },
        fired: fired.then_some(value),
    })
}

/// An alert's evaluation over a run, ready to write: the record as it should be stored, and the
/// value that fired it, if one did.
#[derive(Debug, Clone, PartialEq)]
pub struct Evaluated {
    pub record: AlertRecord,
    pub fired: Option<f64>,
}

/// When the minutes that may still change an alert begin: the alert's side and status were last
/// written at `updated_at` (from a value seen then, or as it was armed), so only a minute that
/// opened after it happened after that value. A minute an every-time alert spent cooling down
/// after firing never fires it later.
fn unseen_since(alert: &AlertRecord) -> Timestamp {
    let mut since = alert.updated_at;
    if let Some(armed) = alert.armed_at {
        since = since.max(armed);
    }
    if alert.definition.frequency == AlertFrequency::EveryTime
        && let Some(at) = alert.last_triggered_at
    {
        since = since.max(at + REFIRE_INTERVAL);
    }
    since
}

/// Evaluates an armed alert over the minutes before `now`, with the rules of `evaluate`: first the
/// extreme on the far side of the level from where the value was last seen (the high when it was
/// below, the low when it was above), then the current value. Only the minutes that opened after
/// the alert was last written count (`unseen_since`), so the extreme came after the side it is
/// compared with and before the current value: the order is one the value really took, and a
/// spike that crossed and came back fires at its extreme, even when the run that saw it could not
/// write it. Prices from before the person armed the alert never fire it. Nothing when nothing
/// changes.
pub fn evaluate_minute(alert: &AlertRecord, reading: Reading, now: Timestamp) -> Option<Evaluated> {
    let extreme = range_since(reading.minutes, unseen_since(alert)).and_then(|range| {
        match (alert.side, alert.definition.condition) {
            (Some(AlertSide::Below), _) | (None, AlertCondition::Above) => Some(range.high),
            (Some(AlertSide::Above), _) | (None, AlertCondition::Below) => Some(range.low),
            (None, _) => None,
        }
    });
    let mut record = alert.clone();
    let mut fired = None;
    let mut changed = false;
    for value in extreme
        .map(Some)
        .into_iter()
        .chain(iter::once(reading.value))
    {
        let Some(outcome) = evaluate(&record, value, now) else {
            continue;
        };
        changed = true;
        fired = fired.or(outcome.fired);
        record = AlertRecord {
            status: outcome.status,
            side: outcome.side,
            trigger_count: record.trigger_count + u32::from(outcome.fired.is_some()),
            last_triggered_at: outcome
                .fired
                .map_or(record.last_triggered_at, |_| Some(now)),
            last_value: outcome.fired.or(record.last_value),
            updated_at: now,
            ..record
        };
    }
    changed.then_some(Evaluated { record, fired })
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::{
        alerts::store::AlertDefinition,
        store::{AccountId, AlertId, Revision},
    };

    fn alert(condition: AlertCondition, frequency: AlertFrequency) -> AlertRecord {
        AlertRecord {
            id: AlertId::new(),
            owner: AccountId::new(),
            definition: AlertDefinition {
                instrument: InstrumentId::parse("BTC-PERP").unwrap(),
                metric: AlertMetric::Price,
                condition,
                level: 100.0,
                frequency,
                expires_at: None,
                message: None,
            },
            status: AlertStatus::Active,
            side: condition
                .starts_from_current_side()
                .then_some(AlertSide::Below),
            trigger_count: 0,
            last_triggered_at: None,
            last_value: None,
            revision: Revision::FIRST,
            armed_at: Some(Timestamp::from_unix_ms(0)),
            created_at: Timestamp::from_unix_ms(0),
            updated_at: Timestamp::from_unix_ms(0),
        }
    }

    const NOW: Timestamp = Timestamp::from_unix_ms(1_000_000);

    fn fired(alert: &AlertRecord, value: f64) -> Option<f64> {
        evaluate(alert, Some(value), NOW).and_then(|outcome| outcome.fired)
    }

    #[test]
    fn crossings_fire_when_the_value_changes_side_in_their_direction() {
        use AlertCondition::*;
        let once = AlertFrequency::Once;
        assert_eq!(fired(&alert(Crossing, once), 101.0), Some(101.0));
        assert_eq!(fired(&alert(CrossingUp, once), 101.0), Some(101.0));
        assert_eq!(fired(&alert(CrossingDown, once), 101.0), None);
        let mut above = alert(CrossingDown, once);
        above.side = Some(AlertSide::Above);
        assert_eq!(fired(&above, 99.5), Some(99.5));
        // Touching the level is not crossing it, and staying on a side changes nothing.
        assert_eq!(evaluate(&alert(Crossing, once), Some(100.0), NOW), None);
        assert_eq!(evaluate(&alert(Crossing, once), Some(90.0), NOW), None);
    }

    #[test]
    fn a_crossing_the_other_way_moves_the_side_without_firing() {
        let mut alert = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        alert.side = Some(AlertSide::Above);
        assert_eq!(
            evaluate(&alert, Some(90.0), NOW),
            Some(Outcome {
                side: Some(AlertSide::Below),
                status: AlertStatus::Active,
                fired: None
            })
        );
    }

    #[test]
    fn greater_and_less_than_fire_at_once_when_already_past_the_level() {
        let above = alert(AlertCondition::Above, AlertFrequency::Once);
        assert_eq!(above.side, None);
        assert_eq!(fired(&above, 150.0), Some(150.0));
        let below = alert(AlertCondition::Below, AlertFrequency::Once);
        assert_eq!(fired(&below, 150.0), None);
        assert_eq!(fired(&below, 50.0), Some(50.0));
        assert_eq!(evaluate(&above, Some(100.0), NOW), None);
    }

    #[test]
    fn once_stops_and_every_time_waits_a_minute_before_firing_again() {
        let once = evaluate(
            &alert(AlertCondition::Crossing, AlertFrequency::Once),
            Some(101.0),
            NOW,
        )
        .unwrap();
        assert_eq!(once.status, AlertStatus::Triggered);
        let mut every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        let outcome = evaluate(&every, Some(101.0), NOW).unwrap();
        assert_eq!(outcome.status, AlertStatus::Active);
        assert_eq!(outcome.fired, Some(101.0));
        every.side = Some(AlertSide::Above);
        every.last_triggered_at = Some(NOW);
        // A cross back within the minute is held back, not lost: the side stays, so it fires
        // once the minute is up if the value is still there.
        let soon = NOW + Duration::from_secs(30);
        assert_eq!(evaluate(&every, Some(99.0), soon), None);
        let later = NOW + REFIRE_INTERVAL;
        assert_eq!(
            evaluate(&every, Some(99.0), later).unwrap().fired,
            Some(99.0)
        );
        // A move that would not fire still records its side while cooling.
        let mut above = alert(AlertCondition::Above, AlertFrequency::EveryTime);
        above.side = Some(AlertSide::Above);
        above.last_triggered_at = Some(NOW);
        let below = evaluate(&above, Some(99.0), soon).unwrap();
        assert_eq!((below.side, below.fired), (Some(AlertSide::Below), None));
        above.side = Some(AlertSide::Below);
        assert_eq!(evaluate(&above, Some(101.0), soon), None);
        assert_eq!(
            evaluate(&above, Some(101.0), later).unwrap().fired,
            Some(101.0)
        );
    }

    #[test]
    fn alerts_past_their_expiration_expire_without_firing() {
        let mut alert = alert(AlertCondition::Crossing, AlertFrequency::Once);
        alert.definition.expires_at = Some(NOW);
        let outcome = evaluate(&alert, Some(150.0), NOW).unwrap();
        assert_eq!(outcome.status, AlertStatus::Expired);
        assert_eq!(outcome.fired, None);
        alert.status = AlertStatus::Expired;
        assert_eq!(evaluate(&alert, Some(50.0), NOW), None);
    }

    const MINUTE_OPEN: Timestamp = Timestamp::from_unix_ms(900_000);

    /// A minute that opened at `MINUTE_OPEN + offset` and ranged from `low` to `high`.
    fn minute_at(offset: Duration, high: f64, low: f64) -> MinuteRange {
        MinuteRange {
            open: MINUTE_OPEN + offset,
            range: ValueRange { low, high },
        }
    }

    /// The value `value` now, after `minutes`.
    fn after(minutes: &[MinuteRange], value: f64) -> Reading<'_> {
        Reading {
            value: Some(value),
            minutes,
        }
    }

    #[test]
    fn a_spike_that_crosses_and_comes_back_within_the_minute_fires_at_its_extreme() {
        let spike = [minute_at(Duration::ZERO, 104.0, 97.0)];
        // Below the level, a high above it, back below by the run.
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let evaluated = evaluate_minute(&up, after(&spike, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(evaluated.record.status, AlertStatus::Triggered);
        assert_eq!(evaluated.record.trigger_count, 1);
        // The same from above, through the low.
        let mut down = alert(AlertCondition::CrossingDown, AlertFrequency::Once);
        down.side = Some(AlertSide::Above);
        let dip = [minute_at(Duration::ZERO, 103.0, 96.0)];
        let evaluated = evaluate_minute(&down, after(&dip, 102.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(96.0));
        // A range that stays on its side changes nothing.
        let quiet = [minute_at(Duration::ZERO, 99.5, 97.0)];
        assert_eq!(evaluate_minute(&up, after(&quiet, 98.0), NOW), None);
    }

    #[test]
    fn a_minute_records_where_the_value_ended() {
        let spike = [minute_at(Duration::ZERO, 104.0, 97.0)];
        // Crossing up then back down: an every-time crossing fires once and, cooling, holds the
        // move back down for the next run.
        let every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        let evaluated = evaluate_minute(&every, after(&spike, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(evaluated.record.side, Some(AlertSide::Above));
        assert_eq!(evaluated.record.last_triggered_at, Some(NOW));
        // A crossing up that came back down without firing a down-only alert moves its side.
        let down = alert(AlertCondition::CrossingDown, AlertFrequency::Once);
        let evaluated = evaluate_minute(&down, after(&spike, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(98.0));
        // Greater than fires on the high even when the value is back under the level.
        let above = alert(AlertCondition::Above, AlertFrequency::Once);
        let touch = [minute_at(Duration::ZERO, 101.0, 95.0)];
        let evaluated = evaluate_minute(&above, after(&touch, 96.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(101.0));
    }

    #[test]
    fn prices_from_before_an_alert_was_armed_never_fire_it() {
        let spike = [minute_at(Duration::ZERO, 104.0, 97.0)];
        let mut up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        up.armed_at = Some(MINUTE_OPEN + Duration::from_secs(20));
        assert_eq!(evaluate_minute(&up, after(&spike, 98.0), NOW), None);
        // Armed when the minute opened, or before it was recorded, it counts.
        up.armed_at = Some(MINUTE_OPEN);
        assert!(evaluate_minute(&up, after(&spike, 98.0), NOW).is_some());
        up.armed_at = None;
        assert!(evaluate_minute(&up, after(&spike, 98.0), NOW).is_some());
    }

    #[test]
    fn a_minute_counts_only_after_the_side_it_is_compared_with_was_seen() {
        // Seen below a second into the minute: its high may have come before that, so it says
        // nothing about a move up, and the current value decides.
        let touch = [minute_at(Duration::ZERO, 101.0, 99.0)];
        let mut up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        up.updated_at = MINUTE_OPEN + Duration::from_secs(1);
        assert_eq!(evaluate_minute(&up, after(&touch, 99.0), NOW), None);
        up.updated_at = MINUTE_OPEN;
        assert!(evaluate_minute(&up, after(&touch, 99.0), NOW).is_some());
    }

    #[test]
    fn a_spike_left_unwritten_fires_from_the_minutes_after_it() {
        // A run that saw the spike could not write it; the next reads that minute again.
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let minutes = [
            minute_at(Duration::ZERO, 104.0, 97.0),
            minute_at(Duration::from_secs(60), 99.0, 97.0),
        ];
        let evaluated = evaluate_minute(&up, after(&minutes, 98.0), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(104.0));
        assert_eq!(
            range_since(&minutes, MINUTE_OPEN + Duration::from_secs(1)),
            Some(ValueRange {
                low: 97.0,
                high: 99.0
            })
        );
        assert_eq!(range_since(&minutes, NOW), None);
    }

    #[test]
    fn a_move_while_cooling_down_never_fires_later() {
        // Fired up half a minute before the minute opened; its dip came while it cooled down.
        let dip = [minute_at(Duration::ZERO, 103.0, 97.0)];
        let mut every = alert(AlertCondition::Crossing, AlertFrequency::EveryTime);
        every.side = Some(AlertSide::Above);
        every.last_triggered_at = Some(MINUTE_OPEN - Duration::from_secs(30));
        every.updated_at = MINUTE_OPEN - Duration::from_secs(30);
        let later = MINUTE_OPEN + Duration::from_secs(120);
        assert_eq!(evaluate_minute(&every, after(&dip, 102.0), later), None);
    }

    #[test]
    fn without_a_range_the_current_value_decides_and_expiry_needs_no_value() {
        let up = alert(AlertCondition::CrossingUp, AlertFrequency::Once);
        let current = |value| Reading {
            value,
            minutes: &[],
        };
        assert_eq!(evaluate_minute(&up, current(Some(98.0)), NOW), None);
        let evaluated = evaluate_minute(&up, current(Some(101.0)), NOW).unwrap();
        assert_eq!(evaluated.fired, Some(101.0));
        let mut expiring = up.clone();
        expiring.definition.expires_at = Some(NOW);
        let evaluated = evaluate_minute(&expiring, current(None), NOW).unwrap();
        assert_eq!(evaluated.record.status, AlertStatus::Expired);
        assert_eq!(evaluated.fired, None);
        assert_eq!(evaluate_minute(&up, current(None), NOW), None);
    }

    #[test]
    fn a_reading_ranges_over_its_minutes_and_current_value() {
        let minutes = [
            minute_at(Duration::ZERO, 104.0, 97.0),
            minute_at(Duration::from_secs(60), 99.0, 95.0),
        ];
        assert_eq!(
            after(&minutes, 106.0).range(),
            Some(ValueRange {
                low: 95.0,
                high: 106.0
            })
        );
        assert_eq!(after(&[], 98.0).range(), Some(ValueRange::point(98.0)));
        let unread = Reading {
            value: None,
            minutes: &minutes,
        };
        assert_eq!(unread.range(), None);
        let range = ValueRange {
            low: 95.0,
            high: 106.0,
        };
        assert!(range.reaches(AlertSide::Below, 106.0));
        assert!(!range.reaches(AlertSide::Below, 106.5));
        assert!(range.reaches(AlertSide::Above, 95.0));
        assert!(!range.reaches(AlertSide::Above, 94.5));
        assert_eq!(range.distance(100.0), 5.0);
    }
}
