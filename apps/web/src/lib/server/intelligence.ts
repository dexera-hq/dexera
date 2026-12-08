import {
  API_ENUMS,
  API_LIMITS,
  type CalendarQuery,
  isCategorySet,
  isMarketSet,
  isNewsCursor,
  isOneOf,
  type NewsOverviewQuery,
  type NewsQuery,
  type PositioningQuery,
} from "@dexera/api-client";
import { integerParam, onlyParams } from "./request";

const NEWS_PARAMS = ["categories", "markets", "source", "since_ms", "until_ms", "before", "limit"];
const OVERVIEW_PARAMS = ["start_ms", "end_ms"];

/** True when the query holds only `names`, each at most once. */
function onlyOnce(url: URL, names: readonly string[]): boolean {
  return (
    onlyParams(url, names) &&
    [...url.searchParams.keys()].every((name) => url.searchParams.getAll(name).length === 1)
  );
}

/** A parameter `guard` accepts: undefined when absent, null when malformed. */
function guarded<T extends string>(
  value: string | null,
  guard: (value: unknown) => value is T,
): T | null | undefined {
  if (value === null) return undefined;
  return guard(value) ? value : null;
}

/** A time in Unix milliseconds: undefined when absent, null when malformed. */
const timeParam = (value: string | null) => integerParam(value, 0, Number.MAX_SAFE_INTEGER);

const isNewsSource = (value: unknown) => isOneOf(API_ENUMS.SourceId, value);

/** Shape checks only, against the contract's own patterns: both ends of the span, then the
 *  filters. Rust owns their meaning and checks the span lasts at most a day. */
export function newsQuery(url: URL): NewsQuery | undefined {
  if (!onlyOnce(url, NEWS_PARAMS)) return undefined;
  const get = (name: string) => url.searchParams.get(name);
  const categories = guarded(get("categories"), isCategorySet);
  const markets = guarded(get("markets"), isMarketSet);
  const source = guarded(get("source"), isNewsSource);
  const since = timeParam(get("since_ms"));
  const until = timeParam(get("until_ms"));
  const before = guarded(get("before"), isNewsCursor);
  const limit = integerParam(get("limit"), 1, API_LIMITS.news_page);
  if (
    categories === null ||
    markets === null ||
    source === null ||
    typeof since !== "number" ||
    typeof until !== "number" ||
    before === null ||
    limit === null
  )
    return undefined;
  return { categories, markets, source, since_ms: since, until_ms: until, before, limit };
}

/** Both ends of the span; Rust checks it lasts at most a day. */
export function overviewQuery(url: URL): NewsOverviewQuery | undefined {
  if (!onlyOnce(url, OVERVIEW_PARAMS)) return undefined;
  const start = timeParam(url.searchParams.get("start_ms"));
  const end = timeParam(url.searchParams.get("end_ms"));
  return typeof start === "number" && typeof end === "number"
    ? { start_ms: start, end_ms: end }
    : undefined;
}

/** Both ends of the span; Rust checks it lasts at most a quarter. */
export function calendarQuery(url: URL): CalendarQuery | undefined {
  if (!onlyOnce(url, OVERVIEW_PARAMS)) return undefined;
  const start = timeParam(url.searchParams.get("start_ms"));
  const end = timeParam(url.searchParams.get("end_ms"));
  return typeof start === "number" && typeof end === "number"
    ? { start_ms: start, end_ms: end }
    : undefined;
}

/** Optionally, the moment positioning is read as of; Rust reads now for one still to come. */
export function positioningQuery(url: URL): PositioningQuery | undefined {
  if (!onlyOnce(url, ["as_of_ms"])) return undefined;
  const asOf = timeParam(url.searchParams.get("as_of_ms"));
  return asOf === null ? undefined : { as_of_ms: asOf };
}
