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
const SPAN_PARAMS = ["start_ms", "end_ms"];
const CALENDAR_PARAMS = [
  "start_ms",
  "end_ms",
  "countries",
  "importance",
  "sectors",
  "include_crypto",
];
const COUNTRY_LIST = /^[A-Za-z]{2}(,[A-Za-z]{2}){0,59}$/;
const EVENT_ID_PATTERN = /^[A-Za-z0-9:._-]{1,80}$/;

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

const isNewsSource = (value: unknown) => isOneOf(API_ENUMS.FeedId, value);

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

/** Both ends of a span, for the day's overview. Rust checks how long it lasts: at most a day. */
export function spanQuery(url: URL): NewsOverviewQuery | undefined {
  if (!onlyOnce(url, SPAN_PARAMS)) return undefined;
  const start = timeParam(url.searchParams.get("start_ms"));
  const end = timeParam(url.searchParams.get("end_ms"));
  return typeof start === "number" && typeof end === "number"
    ? { start_ms: start, end_ms: end }
    : undefined;
}

function listOfEnum(value: string | null, allowed: readonly string[]): string | null | undefined {
  if (value === null || value === "") return undefined;
  const parts = value.split(",");
  if (parts.some((part) => !allowed.includes(part))) return null;
  return value;
}

/** Validated query parameters for `/api/intelligence/calendar`. */
export function calendarQuery(url: URL): CalendarQuery | undefined {
  if (!onlyOnce(url, CALENDAR_PARAMS)) return undefined;
  const get = (name: string) => url.searchParams.get(name);
  const start = timeParam(get("start_ms"));
  const end = timeParam(get("end_ms"));
  if (typeof start !== "number" || typeof end !== "number") return undefined;
  const rawCountries = get("countries");
  const countries =
    rawCountries === null || rawCountries === ""
      ? undefined
      : COUNTRY_LIST.test(rawCountries)
        ? rawCountries.toUpperCase()
        : null;
  const importance = listOfEnum(get("importance"), API_ENUMS.EventImportance);
  const sectors = listOfEnum(get("sectors"), API_ENUMS.EconomicSector);
  const rawCrypto = get("include_crypto");
  const includeCrypto =
    rawCrypto === null
      ? undefined
      : rawCrypto === "true"
        ? true
        : rawCrypto === "false"
          ? false
          : null;
  if (countries === null || importance === null || sectors === null || includeCrypto === null)
    return undefined;
  return {
    start_ms: start,
    end_ms: end,
    ...(countries !== undefined ? { countries } : {}),
    ...(importance !== undefined ? { importance } : {}),
    ...(sectors !== undefined ? { sectors } : {}),
    ...(includeCrypto !== undefined ? { include_crypto: includeCrypto } : {}),
  };
}

/** Shape check for an economic calendar series id before calling the API. */
export function isEconomicEventId(value: string): boolean {
  return EVENT_ID_PATTERN.test(value) && !value.includes("..");
}

/** Optionally, the moment positioning is read as of; Rust reads now for one still to come. */
export function positioningQuery(url: URL): PositioningQuery | undefined {
  if (!onlyOnce(url, ["as_of_ms"])) return undefined;
  const asOf = timeParam(url.searchParams.get("as_of_ms"));
  return asOf === null ? undefined : { as_of_ms: asOf };
}
