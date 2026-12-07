import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_METRICS,
  type Alert,
  type AlertCondition,
  type AlertFrequency,
  type AlertMetric,
  type AlertNotification,
  API_ALERT_METRICS,
  type DelistingNotification,
  type Instrument,
  type MentionNotification,
  type Ticker,
} from "@dexera/api-client";
import {
  change24h,
  FUNDING_EVERY,
  formatAnnualFunding,
  formatChange,
  formatFundingRate,
  formatPrice,
  formatUsdCompact,
  formatVolume,
  priceDecimals,
} from "@/lib/market-format";
import { clamp } from "@/lib/scale";
import { atTime, DAY_MS, MINUTE_MS } from "@/lib/time";

/**
 * How each metric reads: its name, the form's level field, the button that fills the field with
 * the market's value, and what its level is called when out of range. Where it can be watched
 * and which levels it takes come from the contract (`API_ALERT_METRICS`).
 */
const METRIC_COPY = {
  price: { label: "Price", field: "Price", current: "Use current price", range: "a price" },
  change_24h: {
    label: "24h change",
    field: "Change (%)",
    current: "Use current change",
    range: "a change",
  },
  volume_24h: {
    label: "24h volume",
    field: "Volume",
    current: "Use current volume",
    range: "a volume",
  },
  funding_rate: {
    label: "Funding rate",
    field: "Funding (% per hour)",
    current: "Use current rate",
    range: "a funding rate",
  },
  open_interest: {
    label: "Open interest",
    field: "Open interest ($)",
    current: "Use current open interest",
    range: "an open interest",
  },
} as const satisfies Record<
  AlertMetric,
  { label: string; field: string; current: string; range: string }
>;

/** What `metric` is called: "Funding rate". */
export const metricLabel = (metric: AlertMetric) => METRIC_COPY[metric].label;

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

/** What the form's level field is called for `metric`. */
export const levelLabel = (metric: AlertMetric) => METRIC_COPY[metric].field;

/** What the button that fills the level with the market's value says for `metric`. */
export const useCurrentLabel = (metric: AlertMetric) => METRIC_COPY[metric].current;

/** Whether `metric` can be watched on `instrument`'s kind of market; any, while it is unknown. */
export function watches(metric: AlertMetric, instrument: Pick<Instrument, "kind"> | undefined) {
  const markets: readonly Instrument["kind"][] = API_ALERT_METRICS[metric].markets;
  return instrument === undefined || markets.includes(instrument.kind);
}

/** A select's options: each of an enum's values, in the contract's order, with its label. */
const optionsOf = <Value extends string>(values: readonly Value[], labels: Record<Value, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

export const METRIC_OPTIONS = ALERT_METRICS.map((value) => ({ value, label: metricLabel(value) }));
export const CONDITION_OPTIONS = optionsOf(ALERT_CONDITIONS, CONDITION_LABELS);
export const FREQUENCY_OPTIONS = optionsOf(ALERT_FREQUENCIES, FREQUENCY_LABELS);

/** The metrics `instrument` can be watched on: a spot market has no funding or open interest. */
export function metricOptionsFor(instrument: Instrument | undefined) {
  return METRIC_OPTIONS.filter((option) => watches(option.value, instrument));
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
    : `${alert.instrument} ${metricLabel(alert.metric).toLowerCase()}`;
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
    `${metricLabel(notification.metric)} at ${formatValue(notification.metric, notification.value, instrument)}`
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

/**
 * Why `level` cannot be an alert's level for `metric`, from the bounds the API checks
 * (`API_ALERT_METRICS`); null when it can. An amount must be above zero; a percentage stays in
 * its range, which the message states.
 */
export function levelProblem(metric: AlertMetric, level: number | null): string | null {
  if (level === null) return "Enter a number, like 50010 or 50.01k.";
  const { min, exclusive_min, max } = API_ALERT_METRICS[metric];
  if (exclusive_min) {
    if (level <= min)
      return `Enter ${METRIC_COPY[metric].range} above ${min === 0 ? "zero" : min}.`;
    return level > max ? "That level is too large." : null;
  }
  return level < min || level > max
    ? `Enter ${METRIC_COPY[metric].range} from ${min.toLocaleString("en-US")}% to ${max.toLocaleString("en-US")}%.`
    : null;
}

/**
 * What a typed level means, when its digits alone could mislead: a funding rate per hour and
 * per year, or an amount with its `k`, `m` or `b` multiplied out. Null otherwise.
 */
export function levelReading(
  metric: AlertMetric,
  level: number | null,
  instrument: Instrument | undefined,
): string | null {
  if (level === null || levelProblem(metric, level)) return null;
  switch (metric) {
    case "funding_rate":
      return `${formatFundingRate(level / 100)} ${FUNDING_EVERY}, ${formatAnnualFunding(level / 100)} a year`;
    case "open_interest":
    case "volume_24h":
      return level >= 1_000 ? formatValue(metric, level, instrument) : null;
    case "price":
    case "change_24h":
      return null;
  }
}

/** The value of `metric` in `ticker`, as the API checks alerts against it; null when the
 *  market does not report it, such as funding on a spot market. */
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
  switch (metric) {
    case "price":
      return value.toFixed(decimals);
    case "change_24h":
      return String(Math.round(value * 100) / 100);
    case "funding_rate":
      // Four decimals of a percent, as the rate shows; never exponent notation.
      return levelField(Math.round(value * 10_000) / 10_000);
    case "volume_24h":
    case "open_interest":
      return String(Math.round(value));
  }
}
