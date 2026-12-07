import {
  API_ENUMS,
  API_LIMITS,
  isInstrumentId,
  isNewsCursor,
  isOneOf,
  type NewsOverviewQuery,
  type NewsQuery,
} from "@dexera/api-client";
import { onlyParams } from "./request";

const single = (url: URL) =>
  [...url.searchParams.keys()].every((key) => url.searchParams.getAll(key).length === 1);

/** A whole number in `[min, max]`, or undefined. */
function whole(value: string | null, min: number, max: number): number | undefined {
  if (value === null || !/^\d{1,16}$/.test(value)) return undefined;
  const number = Number(value);
  return number >= min && number <= max ? number : undefined;
}

/** Shape checks only; Rust owns the filters and their meaning. */
export function newsQuery(url: URL): NewsQuery | undefined {
  if (
    !onlyParams(url, ["categories", "markets", "source", "since_ms", "until_ms", "before", "limit"])
  )
    return undefined;
  if (!single(url)) return undefined;
  const get = (name: string) => url.searchParams.get(name);
  const categories = get("categories");
  const markets = get("markets");
  const source = get("source");
  const since = get("since_ms");
  const until = get("until_ms");
  const before = get("before");
  const limit = get("limit");
  const sinceMs = since === null ? undefined : whole(since, 0, Number.MAX_SAFE_INTEGER);
  const untilMs = until === null ? undefined : whole(until, 0, Number.MAX_SAFE_INTEGER);
  const pageSize = limit === null ? undefined : whole(limit, 1, API_LIMITS.news_page);
  if (
    (categories !== null &&
      !categories.split(",").every((category) => isOneOf(API_ENUMS.NewsCategory, category))) ||
    (markets !== null && !markets.split(",").every(isInstrumentId)) ||
    (source !== null && !isOneOf(API_ENUMS.NewsSourceId, source)) ||
    (since !== null && sinceMs === undefined) ||
    (until !== null && untilMs === undefined) ||
    (before !== null && !isNewsCursor(before)) ||
    (limit !== null && pageSize === undefined)
  )
    return undefined;
  return {
    categories: categories ?? undefined,
    markets: markets ?? undefined,
    source: source ?? undefined,
    since_ms: sinceMs,
    until_ms: untilMs,
    before: before ?? undefined,
    limit: pageSize,
  };
}

/** Both ends of the span; Rust checks it lasts at most a day. */
export function overviewQuery(url: URL): NewsOverviewQuery | undefined {
  if (!onlyParams(url, ["start_ms", "end_ms"]) || !single(url)) return undefined;
  const start = whole(url.searchParams.get("start_ms"), 0, Number.MAX_SAFE_INTEGER);
  const end = whole(url.searchParams.get("end_ms"), 0, Number.MAX_SAFE_INTEGER);
  return start === undefined || end === undefined ? undefined : { start_ms: start, end_ms: end };
}
