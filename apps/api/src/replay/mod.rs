//! Stateless, cursor-bounded manual market replay. Nothing here can submit an order or write a wallet.
mod chart;
mod history;
mod position;
use crate::{
    AppState, auth,
    error::{ApiError, ErrorResponse},
    limits::Action,
    market::{
        Candle, DataSource, FUNDING_INTERVAL, FundingPoint, InstrumentId, InstrumentKind, Interval,
    },
    portfolio::{PortfolioError, PortfolioSide},
    store::WalletId,
    wallets::units::{Fixed, Unreadable},
};
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
};
pub(crate) use history::ReplayCache;
use position::Seed;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

const MIN: i64 = Interval::OneMinute.millis();
const HOUR: i64 = FUNDING_INTERVAL.as_millis() as i64;
const WARMUP: i64 = 120;
pub const STEPS: u16 = 180;
const FEE: Fixed = Fixed::from_units(50_000); // 5 bps
const SLIP: Fixed = Fixed::from_units(20_000); // 2 bps
const ONE: Fixed = Fixed::from_units(Fixed::SCALE);
fn floor(at: i64) -> i64 {
    Interval::OneMinute.open_of(at)
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
pub struct ReplayQuery {
    pub instrument: InstrumentId,
    /// Optional historical chart context at the pinned start. Execution always uses minutes.
    pub chart_interval: Option<Interval>,
    pub start_ms: i64,
    pub end_ms: Option<i64>,
    pub version: Option<String>,
    #[serde(default)]
    pub step: u16,
    pub entered: Option<u16>,
    pub side: Option<PortfolioSide>,
    #[serde(default)]
    pub exit: u8,
    pub wallet: Option<WalletId>,
    pub number: Option<u32>,
}

impl ReplayQuery {
    fn valid(&self, now: i64) -> bool {
        let seeded = self.wallet.is_some();
        self.start_ms >= WARMUP * MIN
            && self.chart_interval.is_none_or(|interval| {
                self.step == 0
                    && self.version.is_some()
                    && self.end_ms.is_some()
                    && interval != Interval::OneMinute
            })
            && self.start_ms <= now
            && self.start_ms == floor(self.start_ms)
            && self.end_ms.is_none_or(|end| {
                end >= self.start_ms
                    && end <= floor(now)
                    && end <= self.start_ms + i64::from(STEPS) * MIN
                    && end == floor(end)
            })
            && self
                .version
                .as_deref()
                .is_none_or(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
            && self.step <= STEPS
            && self.exit <= 1
            && seeded == self.number.is_some()
            && self.entered.is_some() == self.side.is_some()
            && self
                .entered
                .is_none_or(|e| !seeded && e > 0 && e <= self.step)
            && (self.exit == 0
                || self.step > self.entered.unwrap_or(0) && (seeded || self.entered.is_some()))
            && (self.instrument.kind() == InstrumentKind::Perpetual
                || (!seeded && self.side != Some(PortfolioSide::Short)))
    }
}

#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct ReplayRange {
    pub from_ms: i64,
    pub to_ms: i64,
}
#[derive(Debug, Serialize, ToSchema)]
pub struct ReplayPosition {
    pub short: bool,
    pub quantity: f64,
    /// Average entry price of the remaining inventory.
    pub basis: f64,
    /// Total acquisition cost (entry proceeds for a short) of that inventory.
    pub cost_basis: f64,
    pub fees: f64,
    pub funding: f64,
    pub net: f64,
    pub opening_price: f64,
    pub opening_at_ms: i64,
    pub exit_price: Option<f64>,
    pub actual_net: Option<f64>,
}
#[derive(Serialize, ToSchema)]
pub struct ReplayNextTrade {
    pub number: u32,
    pub instrument: InstrumentId,
    pub opened_at_ms: i64,
    pub short: bool,
}
#[derive(Serialize, ToSchema)]
pub struct ReplayFrame {
    pub cursor_ms: i64,
    pub end_ms: i64,
    pub version: String,
    pub ranges: Vec<ReplayRange>,
    pub candles: Vec<Candle>,
    /// Older chart candles through the starting minute, only on an interval request.
    pub chart: Option<chart::ReplayChart>,
    pub position: Option<ReplayPosition>,
    /// The following opening in this wallet, only after exit or when the start is unavailable.
    pub next_trade: Option<ReplayNextTrade>,
    pub source: DataSource,
    pub missing_basis: bool,
    pub max_step: u16,
}

#[utoipa::path(get, path = "/v1/replay", tag = "market", security(("session" = [])), params(ReplayQuery),
    responses((status = 200, body = ReplayFrame), (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse), (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse), (status = 429, body = ErrorResponse), (status = 503, body = ErrorResponse)))]
pub async fn replay_frame(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<ReplayQuery>, QueryRejection>,
) -> Result<Json<ReplayFrame>, ApiError> {
    let owner = auth::authenticate(&state, &headers).await?.account.id;
    let Query(q) = query.map_err(|_| ApiError::InvalidRequest)?;
    let now = state.services()?.clock.now();
    if !q.valid(now.unix_ms()) {
        return Err(ApiError::InvalidRequest);
    }
    state.spend(Action::Replay, owner, 1)?;
    if q.chart_interval.is_some() {
        state.spend(Action::ReplayChart, owner, 1)?;
    }
    let end = q
        .end_ms
        .unwrap_or_else(|| (q.start_ms + i64::from(STEPS) * MIN).min(floor(now.unix_ms())));
    let (seed, next_trade) = match q.wallet.zip(q.number) {
        Some((wallet, number)) => {
            position::owned(&state, owner, wallet, number, &q, end, now).await?
        }
        None => (None, None),
    };
    let unavailable_start = |missing_basis, next_trade| -> Result<_, ApiError> {
        Ok(Json(ReplayFrame {
            cursor_ms: q.start_ms,
            end_ms: end,
            version: String::new(),
            ranges: vec![],
            candles: vec![],
            chart: None,
            position: None,
            next_trade,
            source: state.market()?.source(),
            missing_basis,
            max_step: STEPS,
        }))
    };
    if q.wallet.is_some() && seed.is_none() {
        return unavailable_start(true, next_trade);
    }
    if seed
        .as_ref()
        .is_some_and(|s| s.source == DataSource::Hyperliquid)
        && state.market()?.source() != DataSource::Hyperliquid
    {
        return Err(ApiError::VenueUnavailable);
    }
    let demo = seed
        .as_ref()
        .is_some_and(|s| s.source == DataSource::Simulated);
    let history = match state
        .replay
        .read(&state, owner, &q, end, now.unix_ms(), demo)
        .await
    {
        // A wallet can retain a trade long after the market leaves the catalog.
        Err(ApiError::UnknownInstrument) if seed.is_some() && q.step == 0 => {
            return unavailable_start(false, next_trade);
        }
        result => result?,
    };
    let version = seed
        .as_ref()
        .map_or_else(|| history.version.clone(), |s| s.version(&history.version));
    if q.version.as_ref().is_some_and(|v| v != &version) {
        return Err(ApiError::ReplayChanged);
    }
    let cursor = q.start_ms + i64::from(q.step) * MIN;
    let span = history
        .ranges
        .iter()
        .find(|r| r.from_ms <= q.start_ms && cursor <= r.to_ms);
    let bars = history
        .bars
        .iter()
        .copied()
        .filter(|b| {
            span.is_some_and(|r| {
                b.time_ms.unix_ms() + MIN >= r.from_ms && b.time_ms.unix_ms() < cursor
            })
        })
        .collect::<Vec<_>>();
    let position = value(&q, seed.as_ref(), &bars, &history.rates).map_err(PortfolioError::from)?;
    let chart = match q.chart_interval {
        Some(interval) if !bars.is_empty() => {
            chart::context(&state, &q, interval, &bars, demo).await?
        }
        _ => None,
    };
    let completed = position.as_ref().is_some_and(|p| p.exit_price.is_some());
    let unavailable = q.step == 0 && span.is_none_or(|s| s.to_ms <= q.start_ms);
    Ok(Json(ReplayFrame {
        version,
        end_ms: end,
        cursor_ms: if q.step == 0 {
            seed.as_ref().map_or(cursor, |s| s.lots[0].at)
        } else {
            cursor
        },
        missing_basis: false,
        ranges: history.ranges.clone(),
        candles: bars,
        chart,
        position,
        next_trade: next_trade.filter(|_| completed || unavailable),
        source: if demo {
            DataSource::Simulated
        } else {
            state.market()?.source()
        },
        max_step: STEPS,
    }))
}

/// Decision instants are the ends of closed bars. A missing hourly rate splits the playable run.
fn ranges(bars: &[Candle], rates: &[FundingPoint], kind: InstrumentKind) -> Vec<ReplayRange> {
    let mut spans: Vec<ReplayRange> = Vec::new();
    for bar in bars {
        let open = bar.time_ms.unix_ms();
        let close = open + MIN;
        if kind == InstrumentKind::Perpetual
            && ((close % HOUR == 0 && settlement(rates, close).is_none())
                || (open % HOUR == 0 && settlement(rates, open).is_none()))
        {
            continue;
        }
        if let Some(span) = spans.last_mut().filter(|r| r.to_ms == open) {
            span.to_ms = close;
        } else {
            spans.push(ReplayRange {
                from_ms: close,
                to_ms: close,
            });
        }
    }
    spans
}
fn settlement(points: &[FundingPoint], hour: i64) -> Option<&FundingPoint> {
    let mut hits = points
        .iter()
        .filter(|p| p.time_ms.unix_ms() >= hour && p.time_ms.unix_ms() < hour + MIN);
    let rate = hits.next()?;
    (hits.next().is_none() && crate::intelligence::funding::is_valid_rate(rate.rate))
        .then_some(rate)
}
fn fixed(n: f64) -> Result<Fixed, Unreadable> {
    Fixed::parse(&format!("{n:.8}"))
}
fn decimal(n: Fixed) -> f64 {
    n.units() as f64 / Fixed::SCALE as f64
}
fn signed(value: Fixed, short: bool) -> Result<Fixed, Unreadable> {
    if short { value.negated() } else { Ok(value) }
}
fn execution(price: Fixed, buy: bool) -> Result<Fixed, Unreadable> {
    let slip = price.times(SLIP)?;
    if buy {
        price.plus(slip)
    } else {
        price.minus(slip)
    }
}

fn value(
    q: &ReplayQuery,
    seed: Option<&Seed>,
    bars: &[Candle],
    rates: &[FundingPoint],
) -> Result<Option<ReplayPosition>, Unreadable> {
    let Some(last) = bars.last() else {
        return Ok(None);
    };
    let (qty, cost, prior, mut fees, mut funding, short, since) = if let Some(s) = seed {
        let cut = if q.step == 0 {
            s.lots[0].at
        } else {
            last.time_ms.unix_ms() + MIN
        };
        let basis = s.at(cut).ok_or(Unreadable)?;
        (
            basis.quantity,
            basis.cost,
            basis.gross,
            basis.fees,
            Fixed::ZERO,
            s.short,
            s.lots[0].at,
        )
    } else {
        let Some(entry) = q.entered else {
            return Ok(None);
        };
        let since = q.start_ms + i64::from(entry) * MIN;
        let bar = bars
            .iter()
            .find(|b| b.time_ms.unix_ms() + MIN == since)
            .ok_or(Unreadable)?;
        let short = q.side == Some(PortfolioSide::Short);
        let cost = execution(fixed(bar.close)?, !short)?;
        (
            ONE,
            cost,
            Fixed::ZERO,
            cost.times(FEE)?,
            Fixed::ZERO,
            short,
            since,
        )
    };
    let cut = last.time_ms.unix_ms() + MIN;
    // Funding settles before a simulated fill at the same instant. Use the last closed
    // minute as the oracle proxy, including when the publication is just after the hour.
    for rate in rates
        .iter()
        .filter(|r| since < r.time_ms.unix_ms() && r.time_ms.unix_ms() <= cut)
    {
        let hour = rate.time_ms.unix_ms().div_euclid(HOUR) * HOUR;
        if settlement(rates, hour) != Some(rate) {
            return Err(Unreadable);
        }
        let index = bars.partition_point(|b| b.time_ms.unix_ms() + MIN <= rate.time_ms.unix_ms());
        let reference = index
            .checked_sub(1)
            .and_then(|i| bars.get(i))
            .ok_or(Unreadable)?;
        // Settlements precede fills at the same instant.
        let held = match seed {
            Some(s) => s.at(rate.time_ms.unix_ms() - 1).ok_or(Unreadable)?.quantity,
            None => qty,
        };
        let payment = held
            .times(fixed(reference.close)?)?
            .times(fixed(rate.rate)?)?;
        funding = funding.minus(signed(payment, short)?)?;
    }
    let mark = match seed.filter(|_| q.step == 0) {
        Some(s) => s.at(s.lots[0].at).ok_or(Unreadable)?.price,
        None => fixed(last.close)?,
    };
    let price = if q.exit == 1 {
        execution(mark, short)?
    } else {
        mark
    };
    let proceeds = qty.times(price)?;
    if q.exit == 1 {
        fees = fees.plus(proceeds.times(FEE)?)?;
    }
    let net = prior
        .plus(signed(proceeds.minus(cost)?, short)?)?
        .minus(fees)?
        .plus(funding)?;
    Ok(Some(ReplayPosition {
        short,
        quantity: decimal(qty),
        basis: decimal(cost.over(qty)?.ok_or(Unreadable)?),
        cost_basis: decimal(cost),
        fees: decimal(fees),
        funding: decimal(funding),
        net: decimal(net),
        opening_at_ms: since,
        opening_price: decimal(
            seed.map_or(cost.over(qty)?.ok_or(Unreadable)?, |s| s.lots[0].price),
        ),
        exit_price: (q.exit == 1).then(|| decimal(price)),
        actual_net: seed.filter(|_| q.exit == 1).map(|s| decimal(s.actual)),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::Timestamp;
    fn bar(open: i64, price: f64) -> Candle {
        Candle {
            time_ms: Timestamp::from_unix_ms(open),
            open: price,
            close: price,
            high: price,
            low: price,
            volume: 1.,
        }
    }
    fn rate(at: i64, value: f64) -> FundingPoint {
        FundingPoint {
            time_ms: Timestamp::from_unix_ms(at),
            rate: value,
        }
    }
    fn query(side: PortfolioSide) -> ReplayQuery {
        ReplayQuery {
            instrument: InstrumentId::parse("SOL-PERP").unwrap(),
            chart_interval: None,
            start_ms: HOUR - 2 * MIN,
            step: 2,
            entered: Some(1),
            side: Some(side),
            exit: 1,
            wallet: None,
            number: None,
            version: None,
            end_ms: None,
        }
    }

    #[test]
    fn long_and_short_pay_adverse_spread_fees_and_opposite_funding_at_the_exit_boundary() {
        let bars = [bar(HOUR - 2 * MIN, 100.), bar(HOUR - MIN, 110.)];
        let rates = [rate(HOUR, 0.001)];
        for (side, basis, exit, funding, net) in [
            (PortfolioSide::Long, 100.02, 109.978, -0.11, 9.743001),
            (PortfolioSide::Short, 99.98, 110.022, 0.11, -10.037001),
        ] {
            let q = query(side);
            let p = value(&q, None, &bars, &rates).unwrap().unwrap();
            assert_eq!(p.basis, basis);
            assert_eq!(p.exit_price, Some(exit));
            assert_eq!(p.funding, funding);
            assert_eq!(p.net, net);
            assert!(p.actual_net.is_none());
            assert_eq!(p.net, value(&q, None, &bars, &rates).unwrap().unwrap().net);
        }
        let after = [rate(HOUR + 12, 0.001)];
        assert_eq!(
            value(&query(PortfolioSide::Long), None, &bars, &after)
                .unwrap()
                .unwrap()
                .funding,
            0.
        );
    }

    #[test]
    fn settlement_published_after_the_hour_uses_only_the_last_closed_price() {
        let bars = [
            bar(HOUR - 2 * MIN, 100.),
            bar(HOUR - MIN, 110.),
            bar(HOUR, 200.),
        ];
        let rates = [rate(HOUR + 44, 0.001)];
        let q = ReplayQuery {
            step: 3,
            ..query(PortfolioSide::Long)
        };
        assert_eq!(
            value(&q, None, &bars, &rates).unwrap().unwrap().funding,
            -0.11
        );
    }

    #[test]
    fn owned_funding_uses_the_quantity_held_before_the_settlement() {
        let lot = |at, n| position::Lot {
            at,
            price: fixed(100.).unwrap(),
            quantity: fixed(n).unwrap(),
            cost: fixed(100. * n).unwrap(),
            fees: Fixed::ZERO,
            gross: Fixed::ZERO,
        };
        let seed = Seed {
            lots: vec![lot(HOUR - 2 * MIN, 2.), lot(HOUR, 4.)],
            short: false,
            actual: Fixed::ZERO,
            source: DataSource::Hyperliquid,
        };
        let bars = [bar(HOUR - 2 * MIN, 100.), bar(HOUR - MIN, 100.)];
        let p = value(
            &query(PortfolioSide::Long),
            Some(&seed),
            &bars,
            &[rate(HOUR, 0.001)],
        )
        .unwrap()
        .unwrap();
        assert_eq!(p.quantity, 4.);
        assert_eq!(p.funding, -0.2);
    }

    #[test]
    fn candle_gaps_and_missing_or_duplicate_hourly_rates_split_coverage() {
        let bars = [
            bar(HOUR - 3 * MIN, 100.),
            bar(HOUR - 2 * MIN, 100.),
            bar(HOUR - MIN, 100.),
            bar(HOUR, 100.),
            bar(HOUR + MIN, 100.),
            bar(HOUR + 3 * MIN, 100.),
        ];
        for rates in [vec![], vec![rate(HOUR, 0.001), rate(HOUR, 0.002)]] {
            let runs = ranges(&bars, &rates, InstrumentKind::Perpetual);
            assert_eq!(
                runs.iter()
                    .map(|r| (r.from_ms, r.to_ms))
                    .collect::<Vec<_>>(),
                vec![
                    (HOUR - 2 * MIN, HOUR - MIN),
                    (HOUR + 2 * MIN, HOUR + 2 * MIN),
                    (HOUR + 4 * MIN, HOUR + 4 * MIN)
                ]
            );
        }
        assert_eq!(ranges(&bars, &[], InstrumentKind::Spot).len(), 2);
    }
}
