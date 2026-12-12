import {
  type CalendarQuery,
  type CotMarket,
  type InstrumentId,
  isCalendarPage,
  isEconomicEventHistory,
  isFundingHistory,
  isFundingOverview,
  isMarketSeasonality,
  isNewsOverview,
  isNewsPage,
  isOutlookOverview,
  isPositioningHistory,
  isPositioningOverview,
  type NewsOverviewQuery,
  type NewsQuery,
  type PositioningQuery,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { errorCode, webJson, withQuery } from "@/lib/web-client";

export const fetchNews = (query: NewsQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.newsArticles, query), isNewsPage, { signal });

export const fetchOverview = (query: NewsOverviewQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.newsOverview, query), isNewsOverview, { signal });

/** What a loader answers when the API has nothing for that market yet. */
const unlessMissing = <T>(load: Promise<T>): Promise<T | null> =>
  load.catch((error: unknown) => {
    if (errorCode(error) === "unknown_market") return null;
    throw error;
  });

export const fetchPositioning = (query: PositioningQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.positioning, query), isPositioningOverview, { signal });

export const fetchPositioningHistory = (
  market: CotMarket,
  query: PositioningQuery,
  signal: AbortSignal,
) =>
  unlessMissing(
    webJson(withQuery(WEB_API.positioningHistory(market), query), isPositioningHistory, {
      signal,
    }),
  );

export const fetchSeasonality = (instrument: InstrumentId, signal: AbortSignal) =>
  unlessMissing(webJson(WEB_API.seasonality(instrument), isMarketSeasonality, { signal }));

export const fetchCalendar = (query: CalendarQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.calendar, query), isCalendarPage, { signal });

export const fetchCalendarEventHistory = (eventId: string, signal: AbortSignal) =>
  webJson(WEB_API.calendarEventHistory(eventId), isEconomicEventHistory, { signal });

export const fetchOutlook = (signal: AbortSignal) =>
  webJson(WEB_API.outlook, isOutlookOverview, { signal });

export const fetchFunding = (signal: AbortSignal) =>
  webJson(WEB_API.funding, isFundingOverview, { signal });

export const fetchFundingHistory = (instrument: InstrumentId, signal: AbortSignal) =>
  unlessMissing(webJson(WEB_API.fundingHistory(instrument), isFundingHistory, { signal }));
