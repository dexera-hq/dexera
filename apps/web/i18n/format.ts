import type { Locale } from "@/i18n/config";

const DECIMAL_PATTERN = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function parseDecimal(value: string) {
  if (!DECIMAL_PATTERN.test(value)) {
    throw new RangeError(`Invalid decimal string: ${value}`);
  }
  const negative = value.startsWith("-");
  const unsigned = value.replace(/^[+-]/, "");
  const [integer = "0", fraction = ""] = unsigned.split(".");
  return { negative, integer, fraction };
}

function compareDecimalStrings(left: string, right: string): number {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (a.negative !== b.negative) {
    return a.negative ? -1 : 1;
  }
  const scale = Math.max(a.fraction.length, b.fraction.length);
  const aScaled = BigInt(`${a.integer}${a.fraction.padEnd(scale, "0")}`);
  const bScaled = BigInt(`${b.integer}${b.fraction.padEnd(scale, "0")}`);
  const comparison = aScaled < bScaled ? -1 : aScaled > bScaled ? 1 : 0;
  return a.negative ? -comparison : comparison;
}

function isNegativeDecimal(value: string): boolean {
  const parsed = parseDecimal(value);
  return parsed.negative && /[1-9]/.test(`${parsed.integer}${parsed.fraction}`);
}

function moveDecimalLeft(value: string, places: number): string {
  const parsed = parseDecimal(value);
  const digits = `${parsed.integer}${parsed.fraction}`.padStart(places + 1, "0");
  const split = digits.length - parsed.fraction.length - places;
  const shifted =
    split > 0
      ? `${digits.slice(0, split)}.${digits.slice(split)}`
      : `0.${"0".repeat(-split)}${digits}`;
  return `${parsed.negative ? "-" : ""}${shifted.replace(/\.?0+$/, "") || "0"}`;
}

function formatDecimal(locale: Locale, value: string): string {
  const parsed = parseDecimal(value);
  const formatter = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: parsed.fraction.length,
    maximumFractionDigits: parsed.fraction.length,
  });
  return (formatter.format as unknown as (numericString: string) => string)(value);
}

function formatPercent(locale: Locale, value: string): string {
  const parsed = parseDecimal(value);
  const formatter = new Intl.NumberFormat(locale, {
    style: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: parsed.fraction.length,
    maximumFractionDigits: parsed.fraction.length,
  });
  return (formatter.format as unknown as (numericString: string) => string)(
    moveDecimalLeft(value, 2),
  );
}

function formatInteger(locale: Locale, value: number): string {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError("Integer formatting requires a safe integer.");
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(value);
}

function formatDateTime(
  locale: Locale,
  value: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value) {
    throw new RangeError(`Invalid canonical UTC timestamp: ${value}`);
  }
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
    ...options,
  }).format(date);
}

export {
  compareDecimalStrings,
  formatDateTime,
  formatDecimal,
  formatInteger,
  formatPercent,
  isNegativeDecimal,
  moveDecimalLeft,
};
