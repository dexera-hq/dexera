import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_METRICS,
  type Alert,
  type AlertCondition,
  type AlertFrequency,
  type AlertMetric,
  type AlertNotification,
  API_LIMITS,
  type DelistingNotification,
  type Instrument,
  type MentionNotification,
  type Ticker,
} from "@dexera/api-client";
import {
  change24h,
  formatChange,
  formatFundingRate,
  formatPrice,
  formatUsdCompact,
  formatVolume,
  priceDecimals,
} from "@/lib/market-format";
import { clamp } from "@/lib/scale";
import { atTime, DAY_MS, MINUTE_MS } from "@/lib/time";

export const METRIC_LABELS = {
  price: "Price",
  change_24h: "24h change",
  volume_24h: "24h volume",
  funding_rate: "Funding rate",
  open_interest: "Open interest",
} as const satisfies Record<AlertMetric, string>;

export const CONDITION_LABELS = {
  crossing: "Crossing",
  crossing_up: "Crossing up",
  crossing_down: "Crossing down",
  above: "Greater than",
  below: "Less than",
} as const satisfies Record<AlertCondition, string>;

/** How a condition reads in a sentence about an alert that is waiting. */
const CONDITION_VERBS = {
  crossing: "crosses",
  crossing_up: "crosses above",
  crossing_down: "crosses below",
  above: "is above",
  below: "is below",
} as const satisfies Record<AlertCondition, string>;

/** How a condition reads once it has happened. */
const CONDITION_DONE = {
  crossing: "crossed",
  crossing_up: "crossed above",
  crossing_down: "crossed below",
  above: "went above",
  below: "went below",
} as const satisfies Record<AlertCondition, string>;

export const FREQUENCY_LABELS = {
  once: "Once",
  every_time: "Every time",
} as const satisfies Record<AlertFrequency, string>;

/** What the form's level field is called for each metric. */
export const LEVEL_LABELS = {
  price: "Price",
  change_24h: "Change (%)",
  volume_24h: "Volume",
  funding_rate: "Funding (%/hr)",
  open_interest: "Open interest ($)",
} as const satisfies Record<AlertMetric, string>;

/** Whether a metric is only available on perpetual instruments. */
export function isPerpetualMetric(metric: AlertMetric): boolean {
  return metric === "funding_rate" || metric === "open_interest";
}

/** A select's options: each of an enum's values, in the contract's order, with its label. */
const optionsOf = <Value extends string>(values: readonly Value[], labels: Record<Value, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

export const METRIC_OPTIONS = optionsOf(ALERT_METRICS, METRIC_LABELS);
export const CONDITION_OPTIONS = optionsOf(ALERT_CONDITIONS, CONDITION_LABELS);
export const FREQUENCY_OPTIONS = optionsOf(ALERT_FREQUENCIES, FREQUENCY_LABELS);

/** Metrics offered for `instrument`; spot markets leave out perpetual-only metrics. */
export function metricOptionsFor(instrument: Instrument | undefined) {
  return instrument?.kind === "spot"
    ? METRIC_OPTIONS.filter((option) => !isPerpetualMetric(option.value))
    : METRIC_OPTIONS;
}

/** What an alert watches and its level, as an alert or a notification carries them. */
type Watched = Pick<Alert, "instrument" | "metric" | "condition" | "level">;

/**
 * A value of `metric` as people read it: a price at the instrument's precision, a signed
 * percentage, a compact volume in the base asset, an hourly funding rate or USD open interest.
 * Without the instrument, prices keep two decimals.
 */
export function formatValue(
  metric: AlertMetric,
  value: number,
  instrument: Instrument | undefined,
): string {
  switch (metric) {
    case "price":
      return formatPrice(value, priceDecimals(instrument));
    case "change_24h":
      return formatChange(value / 100);
    case "volume_24h":
      return instrument ? `${formatVolume(value)} ${instrument.base}` : formatVolume(value);
    case "funding_rate":
      return formatFundingRate(value / 100);
    case "open_interest":
      return formatUsdCompact(value);
  }
}

/** "Crossing up 50,010.0" */
export function conditionText(alert: Watched, instrument: Instrument | undefined): string {
  return `${CONDITION_LABELS[alert.condition]} ${formatValue(alert.metric, alert.level, instrument)}`;
}

/** The subject of a sentence: "BTC-PERP" for the price, "BTC-PERP 24h change" otherwise. */
function subject(alert: Watched): string {
  return alert.metric === "price"
    ? alert.instrument
    : `${alert.instrument} ${METRIC_LABELS[alert.metric].toLowerCase()}`;
}

/** "BTC-PERP crosses above 50,010.0" */
export function describeAlert(alert: Watched, instrument: Instrument | undefined): string {
  return `${subject(alert)} ${CONDITION_VERBS[alert.condition]} ${formatValue(alert.metric, alert.level, instrument)}`;
}

/** "BTC-PERP crossed above 50,010.0" */
export function notificationTitle(
  notification: Watched,
  instrument: Instrument | undefined,
): string {
  return `${subject(notification)} ${CONDITION_DONE[notification.condition]} ${formatValue(notification.metric, notification.level, instrument)}`;
}

/** "maya_chen mentioned you in Lobby" */
export function mentionTitle(notification: Pick<MentionNotification, "author" | "room_name">) {
  return `${notification.author.name} mentioned you in ${notification.room_name}`;
}

/** The person's message, or the value that triggered it. */
export function notificationDetail(
  notification: Pick<AlertNotification, "metric" | "value" | "message">,
  instrument: Instrument | undefined,
): string {
  return (
    notification.message ??
    `${METRIC_LABELS[notification.metric]} at ${formatValue(notification.metric, notification.value, instrument)}`
  );
}

/** "BTC-PERP was delisted" */
export function delistingTitle(notification: Pick<DelistingNotification, "instrument">): string {
  return `${notification.instrument} was delisted`;
}

/**
 * Which alert the delisting holds back. The person's message is left out, so the detail never
 * carries what they wrote.
 */
export function delistingDetail(notification: Watched, instrument: Instrument | undefined): string {
  return `Your alert “${describeAlert(notification, instrument)}” can’t trigger until it’s listed again.`;
}

/**
 * The level typed in the form as a number, or why it cannot be one: thousands separators, spaces
 * and a leading `$` are ignored, and `k`, `m` or `b` multiplies, so `50.01k` is 50,010 and
 * `$2.5b` is 2,500,000,000.
 */
export function parseLevel(text: string): number | null {
  const compact = text.replace(/[\s,_]/g, "").toLowerCase();
  const match = /^\$?([+-]?(?:\d+\.?\d*|\.\d+))(k|m|b)?%?$/.exec(compact);
  if (!match) return null;
  const multiplier =
    match[2] === "k" ? 1_000 : match[2] === "m" ? 1_000_000 : match[2] === "b" ? 1_000_000_000 : 1;
  const value = Number(match[1]) * multiplier;
  return Number.isFinite(value) ? value : null;
}

/**
 * A stored level as the form's field shows it: in plain digits, never exponent notation such as
 * `5e-7`, so `parseLevel` reads it back as the same number.
 */
export function levelField(level: number): string {
  const text = String(level);
  const match = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!match) return text;
  const [, sign = "", lead = "", rest = "", exponent = "0"] = match;
  const digits = lead + rest;
  // How many of the digits come before the decimal point.
  const point = 1 + Number(exponent);
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits.padEnd(point, "0")}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/** Why `level` cannot be an alert's level for `metric`, as the API checks it; null when it can. */
export function levelProblem(metric: AlertMetric, level: number | null): string | null {
  if (level === null) return "Enter a number, like 50010 or 50.01k.";
  if (metric === "change_24h") {
    return level < API_LIMITS.alert_change_min || level > API_LIMITS.alert_change_max
      ? `Enter a change from ${API_LIMITS.alert_change_min}% to ${API_LIMITS.alert_change_max.toLocaleString("en-US")}%.`
      : null;
  }
  if (metric === "funding_rate") {
    return level < API_LIMITS.alert_funding_min || level > API_LIMITS.alert_funding_max
      ? `Enter a funding rate from ${API_LIMITS.alert_funding_min}% to ${API_LIMITS.alert_funding_max}%.`
      : null;
  }
  if (level <= 0) return "Enter a level above zero.";
  return level > API_LIMITS.alert_level_max ? "That level is too large." : null;
}

/** The value of `metric` in `ticker`, as the API checks alerts against it; null when absent. */
export function metricValue(metric: AlertMetric, ticker: Ticker): number | null {
  switch (metric) {
    case "price":
      return ticker.last;
    case "change_24h":
      return change24h(ticker) * 100;
    case "volume_24h":
      return ticker.volume_24h;
    case "funding_rate":
      return ticker.perpetual ? ticker.perpetual.funding_rate * 100 : null;
    case "open_interest":
      return ticker.perpetual ? ticker.perpetual.open_interest : null;
  }
}

/**
 * The earliest and latest expiration the form offers at `now`: the first `step` minute mark at
 * least a minute ahead, and the last one within `days`. Time zones are offset by multiples of
 * 15 minutes, so a 5 minute mark is one on the viewer's clock too.
 */
export function expiryBounds(now: number, step: number, days: number): ExpiryBounds {
  const stepMs = step * MINUTE_MS;
  return {
    first: Math.ceil((now + MINUTE_MS) / stepMs) * stepMs,
    last: Math.floor((now + days * DAY_MS) / stepMs) * stepMs,
  };
}

/** The earliest and latest expiration the form offers, as epoch milliseconds. */
export type ExpiryBounds = { first: number; last: number };

/**
 * The expiration for `day` at `time` ("HH:mm"), moved inside `bounds`: a time already past on
 * the first day becomes the first one offered, and likewise past the last day's limit.
 */
export function expiryAt(day: Date, time: string, bounds: ExpiryBounds): number {
  return clamp(atTime(day, time), bounds.first, bounds.last);
}

/** Whether the alert's expiration has passed, so it must get a new one before it runs again. */
export function isLapsed(alert: Pick<Alert, "expires_at">, now: number): boolean {
  return alert.expires_at != null && alert.expires_at <= now;
}

/** The number to start the form's level from: the value rounded to something easy to read. */
export function levelText(metric: AlertMetric, value: number, decimals: number): string {
  if (metric === "change_24h") return String(Math.round(value * 100) / 100);
  if (metric === "funding_rate") return levelField(Math.round(value * 10_000) / 10_000);
  if (metric === "volume_24h" || metric === "open_interest") return String(Math.round(value));
  return value.toFixed(decimals);
}
