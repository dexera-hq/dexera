//! The outlook: one reading per tracked market that puts the day's news beside positioning,
//! funding, seasonality, volatility and the calendar ([ADR 0020]). It is the market-impact model's
//! second stage: `ImpactModel` reads a story's words, `OutlookModel` reads what every source says
//! about a market. Its implementation (`ContextOutlook`, `context-2`) is a few explained rules, each
//! a factor with a direction, a strength, the weight it adds to the score and a typed reason the
//! page words. The score's sign is the lean the page shows on each market (the owner's decision of
//! 2026-12-09), its confidence capped at `MAX_CONFIDENCE`. It is **never a trading signal**:
//! nothing reads it to place, size or allow an order, and no order or execution path may depend on
//! this module. Revisit when trading or risk controls arrive.
//!
//! [ADR 0020]: ../../../../docs/decisions/0020-market-context-sources.md

use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::{Json, extract::State, http::HeaderMap};
use serde::Serialize;
use utoipa::ToSchema;

use super::{
    ImpactDirection, ImpactStrength, ImpactTally, IntelligenceServices, NewsSpan,
    cache::Kept,
    calendar::{self, CalendarEvent, EventImportance},
    funding::{FundingDivergence, FundingStreak, FundingSummary, HELD_STREAK_HOURS, MONTH_DAYS},
    lexicon::TRACKED,
    numbers::MID_PERCENTILE,
    positioning::{CotMarket, Crowding, PositioningSummary},
    stats::{MarketStats, SeasonalWindow, VolRegime, Volatility},
};
use crate::{
    AppState, auth,
    clock::{DAY, Timestamp, hours},
    error::{ApiError, ErrorResponse},
    market::InstrumentId,
    schema::wire_enum,
};

/// The most confident the rules ever are.
pub const MAX_CONFIDENCE: u8 = 60;
/// The score, either way, at which the factors lean: below it they are mixed or unclear.
pub const LEAN_SCORE: i32 = 2;
/// The news an outlook reads: the last day.
pub const NEWS_WINDOW: Duration = DAY;
/// How far ahead an event counts as a catalyst.
pub const CATALYST_WINDOW: Duration = hours(72);
/// How soon a catalyst is close enough to matter most.
pub const CATALYST_SOON: Duration = DAY;
/// How long an isolate keeps the outlook.
pub const CACHE_TTL: Duration = Duration::from_secs(5 * 60);
/// How long it keeps one a source was missing from, so a passing failure clears soon.
pub const RETRY_TTL: Duration = Duration::from_secs(30);

wire_enum! {
    /// Which source a factor comes from.
    FactorKind {
        News = "news",
        Positioning = "positioning",
        Seasonality = "seasonality",
        Volatility = "volatility",
        Catalyst = "catalyst",
        Funding = "funding",
    }
}

wire_enum! {
    /// Why a factor leans the way it does. The page words each one.
    FactorReason {
        /// The day's stories lean one way.
        NewsLeaning = "news_leaning",
        /// The day's stories pull both ways.
        NewsSplit = "news_split",
        /// Speculators are as long as they have been in three years: room to unwind.
        CrowdedLong = "crowded_long",
        /// As short as in three years: room to cover.
        CrowdedShort = "crowded_short",
        /// Speculators added longs this week, a lot for the market.
        SpeculatorsBuying = "speculators_buying",
        SpeculatorsSelling = "speculators_selling",
        /// The weeks ahead rose in most past years.
        SeasonallyStrong = "seasonally_strong",
        SeasonallyWeak = "seasonally_weak",
        /// Volatility is low for its year: moves tend to follow.
        VolatilityCompressed = "volatility_compressed",
        VolatilityElevated = "volatility_elevated",
        /// A scheduled event is near.
        EventAhead = "event_ahead",
        /// Longs pay as much as they have in 90 days: room to unwind.
        FundingCrowdedLong = "funding_crowded_long",
        /// Shorts pay as much as they have in 90 days: room to cover.
        FundingCrowdedShort = "funding_crowded_short",
        /// The price rose this week while funding fell: the move was not bought with leverage.
        PriceUpFundingDown = "price_up_funding_down",
        /// The price fell this week while funding rose: longs added into the fall.
        PriceDownFundingUp = "price_down_funding_up",
    }
}

impl FactorReason {
    /// The source it comes from.
    pub const fn kind(self) -> FactorKind {
        match self {
            Self::NewsLeaning | Self::NewsSplit => FactorKind::News,
            Self::CrowdedLong
            | Self::CrowdedShort
            | Self::SpeculatorsBuying
            | Self::SpeculatorsSelling => FactorKind::Positioning,
            Self::SeasonallyStrong | Self::SeasonallyWeak => FactorKind::Seasonality,
            Self::VolatilityCompressed | Self::VolatilityElevated => FactorKind::Volatility,
            Self::EventAhead => FactorKind::Catalyst,
            Self::FundingCrowdedLong
            | Self::FundingCrowdedShort
            | Self::PriceUpFundingDown
            | Self::PriceDownFundingUp => FactorKind::Funding,
        }
    }
}

/// One source's say on a market.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ToSchema)]
pub struct OutlookFactor {
    /// The reason's source (`FactorReason::kind`).
    pub kind: FactorKind,
    pub reason: FactorReason,
    /// Unclear for factors that say how much, not which way.
    pub direction: ImpactDirection,
    pub strength: ImpactStrength,
    /// What it adds to the score: its strength (1 to 3), positive up, negative down, 0 when it
    /// says how much rather than which way.
    pub weight: i32,
}

impl OutlookFactor {
    pub const fn new(
        reason: FactorReason,
        direction: ImpactDirection,
        strength: ImpactStrength,
    ) -> Self {
        Self {
            kind: reason.kind(),
            reason,
            direction,
            strength,
            weight: strength.signed(direction),
        }
    }
}

/// Where a market's funding stands, from its summary.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct FundingBrief {
    pub latest_apr_pct: f64,
    /// The last 30 days' mean, when there are any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mean_30d_apr_pct: Option<f64>,
    /// Where the latest sits in the last 90 days (or the history there is), 0 to 100.
    #[schema(minimum = 0, maximum = 100)]
    pub percentile: u8,
    pub crowding: Crowding,
    pub streak: FundingStreak,
    pub divergence: FundingDivergence,
    pub latest_ms: Timestamp,
    pub stale: bool,
}

/// Where a market's speculators stand, from the futures market that stands for it.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct PositioningBrief {
    pub market: CotMarket,
    #[schema(minimum = 0, maximum = 100)]
    pub percentile: u8,
    pub crowding: Crowding,
    pub net_share: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub net_change: Option<i64>,
    pub open_interest: i64,
    pub report_date_ms: Timestamp,
    pub stale: bool,
}

/// This month and the weeks ahead in past years.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct SeasonalSnapshot {
    /// 1 to 12, the current month (UTC).
    pub month: u8,
    pub month_mean_pct: f64,
    pub month_median_pct: f64,
    #[schema(minimum = 0, maximum = 100)]
    pub month_hit_rate: u8,
    pub month_samples: u32,
    /// Absent when the statistics were computed in an earlier month.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub month_to_date_pct: Option<f64>,
    pub ahead: SeasonalWindow,
    pub years: u32,
    pub computed_at_ms: Timestamp,
    pub stale: bool,
}

/// Everything Intelligence knows about one market, and the reading it adds up to.
#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct MarketOutlook {
    pub instrument: InstrumentId,
    /// Which way the factors lean together; unclear when they do not.
    pub lean: ImpactDirection,
    /// The factors' weights added up: at least 2 leans up, at most -2 down.
    pub score: i32,
    /// 0 to `max_confidence`.
    #[schema(minimum = 0, maximum = 100)]
    pub confidence: u8,
    pub factors: Vec<OutlookFactor>,
    /// The last day's news about it.
    pub news: ImpactTally,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub positioning: Option<PositioningBrief>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub funding: Option<FundingBrief>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seasonality: Option<SeasonalSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volatility: Option<Volatility>,
    /// The next event of medium importance or more within 72 hours.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_event: Option<CalendarEvent>,
}

/// Every tracked market's outlook, in the tracked order.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct OutlookOverview {
    pub markets: Vec<MarketOutlook>,
    /// The rules' version.
    pub model: String,
    #[schema(minimum = 0, maximum = 100)]
    pub max_confidence: u8,
    /// Which sources could be read; a missing one leaves its parts out.
    pub sources: OutlookSources,
    pub read_at_ms: Timestamp,
}

/// Whether each source answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
pub struct OutlookSources {
    pub news: bool,
    pub positioning: bool,
    pub statistics: bool,
    pub funding: bool,
}

/// What every source says about one market, for a model to read.
pub struct Evidence<'a> {
    pub news: &'a ImpactTally,
    pub positioning: Option<&'a PositioningBrief>,
    pub funding: Option<&'a FundingBrief>,
    pub seasonality: Option<&'a SeasonalSnapshot>,
    pub volatility: Option<&'a Volatility>,
    pub next_event: Option<&'a CalendarEvent>,
    pub now: Timestamp,
}

/// What a model makes of a market's evidence.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Assessment {
    pub lean: ImpactDirection,
    pub score: i32,
    pub confidence: u8,
    pub factors: Vec<OutlookFactor>,
}

/// Reads a market's evidence into factors and a lean. Replaceable, like the news stages.
pub trait OutlookModel: Send + Sync {
    fn version(&self) -> &'static str;
    fn assess(&self, evidence: &Evidence<'_>) -> Assessment;
}

/// The first rules.
pub struct ContextOutlook;

impl OutlookModel for ContextOutlook {
    fn version(&self) -> &'static str {
        "context-2"
    }

    fn assess(&self, evidence: &Evidence<'_>) -> Assessment {
        use ImpactDirection::{Down, Mixed, Unclear, Up};
        use ImpactStrength::{High, Low, Medium};
        let mut factors = Vec::new();
        let news = evidence.news;
        if news.net.abs() >= 3 {
            let strength = match news.net.abs() {
                10.. => High,
                6.. => Medium,
                _ => Low,
            };
            let direction = if news.net > 0 { Up } else { Down };
            factors.push(OutlookFactor::new(
                FactorReason::NewsLeaning,
                direction,
                strength,
            ));
        } else if news.articles >= 3 && news.up > 0 && news.down > 0 {
            factors.push(OutlookFactor::new(FactorReason::NewsSplit, Mixed, Low));
        }
        if let Some(positioning) = evidence.positioning.filter(|brief| !brief.stale) {
            let flow = positioning.net_change.filter(|change| {
                positioning.open_interest > 0
                    && change.unsigned_abs() * 20 >= positioning.open_interest.unsigned_abs()
            });
            match positioning.crowding {
                Crowding::CrowdedLong => {
                    factors.push(OutlookFactor::new(FactorReason::CrowdedLong, Down, Low))
                }
                Crowding::CrowdedShort => {
                    factors.push(OutlookFactor::new(FactorReason::CrowdedShort, Up, Low))
                }
                _ => {
                    if let Some(change) = flow {
                        let (reason, direction) = if change > 0 {
                            (FactorReason::SpeculatorsBuying, Up)
                        } else {
                            (FactorReason::SpeculatorsSelling, Down)
                        };
                        factors.push(OutlookFactor::new(reason, direction, Low));
                    }
                }
            }
        }
        if let Some(funding) = evidence.funding.filter(|brief| !brief.stale) {
            // A long enough streak on the crowded side makes it stronger.
            let held = funding.streak.hours >= HELD_STREAK_HOURS;
            match funding.crowding {
                Crowding::CrowdedLong => factors.push(OutlookFactor::new(
                    FactorReason::FundingCrowdedLong,
                    Down,
                    if held { Medium } else { Low },
                )),
                Crowding::CrowdedShort => factors.push(OutlookFactor::new(
                    FactorReason::FundingCrowdedShort,
                    Up,
                    if held { Medium } else { Low },
                )),
                _ => {}
            }
            match funding.divergence {
                FundingDivergence::PriceUpFundingDown => factors.push(OutlookFactor::new(
                    FactorReason::PriceUpFundingDown,
                    Up,
                    Low,
                )),
                FundingDivergence::PriceDownFundingUp => factors.push(OutlookFactor::new(
                    FactorReason::PriceDownFundingUp,
                    Down,
                    Low,
                )),
                FundingDivergence::None => {}
            }
        }
        if let Some(seasonal) = evidence.seasonality.filter(|snapshot| !snapshot.stale) {
            let ahead = &seasonal.ahead;
            let strength = if ahead.years >= 5 && (ahead.hit_rate >= 80 || ahead.hit_rate <= 20) {
                Medium
            } else {
                Low
            };
            if ahead.years >= 3 && ahead.hit_rate >= 70 && ahead.mean_pct > 0.0 {
                factors.push(OutlookFactor::new(
                    FactorReason::SeasonallyStrong,
                    Up,
                    strength,
                ));
            } else if ahead.years >= 3 && ahead.hit_rate <= 30 && ahead.mean_pct < 0.0 {
                factors.push(OutlookFactor::new(
                    FactorReason::SeasonallyWeak,
                    Down,
                    strength,
                ));
            }
        }
        if let Some(volatility) = evidence.volatility {
            match volatility.regime {
                VolRegime::Compressed => factors.push(OutlookFactor::new(
                    FactorReason::VolatilityCompressed,
                    Unclear,
                    Low,
                )),
                VolRegime::Elevated | VolRegime::Extreme => factors.push(OutlookFactor::new(
                    FactorReason::VolatilityElevated,
                    Unclear,
                    if volatility.regime == VolRegime::Extreme {
                        High
                    } else {
                        Medium
                    },
                )),
                VolRegime::Normal => {}
            }
        }
        if let Some(event) = evidence.next_event {
            let soon = event.at_ms < evidence.now + CATALYST_SOON;
            factors.push(OutlookFactor::new(
                FactorReason::EventAhead,
                Unclear,
                if soon && event.importance == EventImportance::High {
                    High
                } else {
                    Medium
                },
            ));
        }
        let score: i32 = factors.iter().map(|factor| factor.weight).sum();
        let ups = factors
            .iter()
            .filter(|factor| factor.direction == Up)
            .count();
        let downs = factors
            .iter()
            .filter(|factor| factor.direction == Down)
            .count();
        let lean = if score >= LEAN_SCORE {
            Up
        } else if score <= -LEAN_SCORE {
            Down
        } else if ups > 0 && downs > 0 {
            Mixed
        } else {
            Unclear
        };
        let (agree, against) = match lean {
            Up => (ups, downs),
            Down => (downs, ups),
            _ => (0, 0),
        };
        let confidence = (agree * 20 + score.unsigned_abs() as usize * 5)
            .saturating_sub(against * 15)
            .min(MAX_CONFIDENCE as usize);
        Assessment {
            lean,
            score,
            confidence: u8::try_from(confidence).unwrap_or(0),
            factors,
        }
    }
}

fn funding_brief(summary: &FundingSummary, now: Timestamp) -> FundingBrief {
    FundingBrief {
        latest_apr_pct: summary.latest_apr_pct,
        mean_30d_apr_pct: summary.window(MONTH_DAYS).map(|window| window.mean_apr_pct),
        percentile: summary
            .longest()
            .map_or(MID_PERCENTILE, |window| window.percentile),
        crowding: summary.crowding,
        streak: summary.streak.clone(),
        divergence: summary.divergence,
        latest_ms: summary.latest_ms,
        stale: summary.is_stale(now),
    }
}

fn brief(summary: &PositioningSummary) -> PositioningBrief {
    PositioningBrief {
        market: summary.market,
        percentile: summary.percentile,
        crowding: summary.crowding,
        net_share: summary.net_share,
        net_change: summary.net_change,
        open_interest: summary.open_interest,
        report_date_ms: summary.report_date_ms,
        stale: summary.stale,
    }
}

fn seasonal(stats: &MarketStats, now: Timestamp) -> SeasonalSnapshot {
    // The month it is now, not the one they were computed in: a run late in a month is read
    // into the next.
    let today = now.date().first_of_month();
    let same_month = stats.computed_at_ms.date().first_of_month() == today;
    let current = &stats.months[today.month_index()];
    SeasonalSnapshot {
        month: u8::try_from(today.month).unwrap_or(1),
        month_mean_pct: current.mean_pct,
        month_median_pct: current.median_pct,
        month_hit_rate: current.hit_rate,
        month_samples: current.samples,
        month_to_date_pct: stats.month_to_date_pct.filter(|_| same_month),
        ahead: stats.ahead.clone(),
        years: stats.years,
        computed_at_ms: stats.computed_at_ms,
        stale: stats.is_stale(now),
    }
}

/// Every tracked market's outlook from what each source has, the ones that fail left out.
pub async fn read(services: &IntelligenceServices, now: Timestamp) -> OutlookOverview {
    let model = services.outlook_model();
    let mut sources = OutlookSources {
        news: false,
        positioning: false,
        statistics: false,
        funding: false,
    };
    let mut news: HashMap<InstrumentId, ImpactTally> = HashMap::new();
    if let Ok(store) = services.news()
        && let Some(span) = NewsSpan::new(now - NEWS_WINDOW, now + Timestamp::RESOLUTION)
        && let Ok(impacts) = store.impacts(span).await
    {
        sources.news = true;
        for impact in impacts {
            news.entry(impact.instrument)
                .or_default()
                .count(impact.direction, impact.strength);
        }
    }
    let positioning = match services.positioning() {
        Ok(positioning) => positioning.overview(now, now).await.ok(),
        Err(_) => None,
    };
    sources.positioning = positioning.is_some();
    let stats = match services.stats() {
        Ok(stats) => stats.all(now).await.ok(),
        Err(_) => None,
    };
    sources.statistics = stats.is_some();
    let funding = match services.funding() {
        Ok(funding) => funding.all(now).await.ok(),
        Err(_) => None,
    };
    sources.funding = funding.is_some();
    let meetings = match services.meetings() {
        Some(meetings) => meetings.all(now).await.unwrap_or_else(|_| Arc::from([])),
        None => Arc::from([]),
    };
    let markets = TRACKED
        .iter()
        .map(|tracked| {
            let instrument = tracked.id();
            let news = news.get(&instrument).copied().unwrap_or_default();
            let positioning = CotMarket::for_instrument(&instrument).and_then(|market| {
                positioning
                    .as_ref()?
                    .markets
                    .iter()
                    .find(|summary| summary.market == market)
                    .map(brief)
            });
            let stats = stats
                .as_ref()
                .and_then(|all| all.iter().find(|stats| stats.instrument == instrument));
            let seasonality = stats.map(|stats| seasonal(stats, now));
            let volatility = stats
                .filter(|stats| !stats.is_stale(now))
                .and_then(|stats| stats.volatility.clone());
            let funding = funding
                .as_ref()
                .and_then(|all| all.iter().find(|summary| summary.instrument == instrument))
                .map(|summary| funding_brief(summary, now));
            let next_event = calendar::next_for(
                &instrument,
                now,
                CATALYST_WINDOW,
                EventImportance::Medium,
                &meetings,
            );
            let Assessment {
                lean,
                score,
                confidence,
                factors,
            } = model.assess(&Evidence {
                news: &news,
                positioning: positioning.as_ref(),
                funding: funding.as_ref(),
                seasonality: seasonality.as_ref(),
                volatility: volatility.as_ref(),
                next_event: next_event.as_ref(),
                now,
            });
            MarketOutlook {
                instrument,
                lean,
                score,
                confidence,
                factors,
                news,
                positioning,
                funding,
                seasonality,
                volatility,
                next_event,
            }
        })
        .collect();
    OutlookOverview {
        markets,
        model: model.version().to_owned(),
        max_confidence: MAX_CONFIDENCE,
        sources,
        read_at_ms: now,
    }
}

impl OutlookSources {
    /// Whether every source answered.
    pub const fn all(self) -> bool {
        self.news && self.positioning && self.statistics && self.funding
    }
}

/// The outlook an isolate keeps: for `CACHE_TTL`, or `RETRY_TTL` when a source was missing from
/// it, so a passing failure clears soon.
#[derive(Default)]
pub struct OutlookCache(Kept<OutlookOverview>);

impl OutlookCache {
    pub fn fresh(&self, now: Timestamp) -> Option<OutlookOverview> {
        self.0.fresh(now)
    }

    pub fn keep(&self, overview: &OutlookOverview, now: Timestamp) {
        let ttl = if overview.sources.all() {
            CACHE_TTL
        } else {
            RETRY_TTL
        };
        self.0.keep(overview.clone(), now + ttl);
    }
}

/// Every tracked market's outlook: the day's news, positioning, seasonality, volatility and the
/// next event, and the reading they add up to.
#[utoipa::path(
    get,
    path = "/v1/intelligence/outlook",
    tag = "intelligence",
    security(("session" = [])),
    responses(
        (status = 200, description = "Every tracked market's outlook", body = OutlookOverview),
        (status = 401, description = "Missing, unknown or expired session", body = ErrorResponse),
        (status = 503, description = "Intelligence is not configured", body = ErrorResponse)
    )
)]
pub async fn outlook(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<OutlookOverview>, ApiError> {
    auth::authenticate(&state, &headers).await?;
    let services = state.intelligence()?;
    let now = services.clock.now();
    if let Some(overview) = services.outlook.fresh(now) {
        return Ok(Json(overview));
    }
    let overview = read(services, now).await;
    services.outlook.keep(&overview, now);
    Ok(Json(overview))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> Timestamp {
        Timestamp::from_unix_ms(1_796_700_000_000)
    }

    #[test]
    fn factors_add_up_to_a_capped_lean() {
        let news = ImpactTally {
            articles: 8,
            up: 6,
            down: 1,
            mixed: 1,
            net: 7,
        };
        let seasonal = SeasonalSnapshot {
            month: 12,
            month_mean_pct: 3.0,
            month_median_pct: 2.0,
            month_hit_rate: 75,
            month_samples: 4,
            month_to_date_pct: None,
            ahead: SeasonalWindow {
                weeks: 4,
                mean_pct: 5.0,
                hit_rate: 75,
                ups: 3,
                years: 4,
            },
            years: 4,
            computed_at_ms: now(),
            stale: false,
        };
        let Assessment {
            lean,
            score,
            confidence,
            factors,
        } = ContextOutlook.assess(&Evidence {
            news: &news,
            positioning: None,
            funding: None,
            seasonality: Some(&seasonal),
            volatility: None,
            next_event: None,
            now: now(),
        });
        assert_eq!(lean, ImpactDirection::Up);
        assert!(confidence <= MAX_CONFIDENCE && confidence > 0);
        assert_eq!(factors.len(), 2);
        assert_eq!(
            score,
            factors.iter().map(|factor| factor.weight).sum::<i32>()
        );
        assert_eq!(score, 3, "news medium (2) and the season low (1)");
        assert!(
            factors
                .iter()
                .all(|factor| factor.kind == factor.reason.kind())
        );

        let quiet = ImpactTally::default();
        let Assessment {
            lean,
            confidence,
            factors,
            ..
        } = ContextOutlook.assess(&Evidence {
            news: &quiet,
            positioning: None,
            funding: None,
            seasonality: Some(&SeasonalSnapshot {
                stale: true,
                ..seasonal
            }),
            volatility: None,
            next_event: None,
            now: now(),
        });
        assert_eq!((lean, confidence), (ImpactDirection::Unclear, 0));
        assert!(factors.is_empty(), "stale statistics say nothing");
    }
}
