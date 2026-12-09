import assert from "node:assert/strict";
import test from "node:test";
import {
  FUNDING_EVERY,
  formatAnnualFunding,
  formatCount,
  formatCountdown,
  formatFundingRate,
  formatSigned,
  formatSignedPercent,
  formatUsdCompact,
  fundingPayer,
  ordinal,
  premium,
  rangePosition,
  rangeShare,
} from "../src/lib/market-format";
import { timeLeft } from "../src/lib/time";

test("signed figures, counts and ordinals read alike everywhere", () => {
  assert.equal(formatSignedPercent(4.25), "+4.3%");
  assert.equal(formatSignedPercent(-0.8), "-0.8%");
  // What rounds to zero carries no sign.
  assert.equal(formatSignedPercent(-0.04), "0.0%");
  assert.equal(formatSignedPercent(0.1234, 3), "+0.123%");
  assert.equal(formatSigned(1.26), "+1.3");
  assert.equal(formatCount(-1234), "-1,234");
  assert.equal(formatCount(1234), "1,234");
  assert.equal(formatCount(1234, true), "+1,234");
  assert.equal(formatCount(0, true), "0");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 52, 83, 100, 101].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "52nd",
    "83rd",
    "100th",
    "101st",
  ]);
});

test("a value's place in a range is held within it, the middle when it has no width", () => {
  assert.equal(rangeShare(15, 10, 20), 0.5);
  assert.equal(rangeShare(5, 10, 20), 0);
  assert.equal(rangeShare(25, 10, 20), 1);
  assert.equal(rangeShare(10, 10, 10), 0.5);
});

test("time left reads in its two largest units", () => {
  const minute = 60_000;
  assert.equal(timeLeft(2 * 24 * 60 * minute + 14 * 60 * minute + 5 * minute, 0), "2d 14h");
  assert.equal(timeLeft(5 * 60 * minute + 20 * minute, 0), "5h 20m");
  assert.equal(timeLeft(12 * minute, 0), "12m");
  assert.equal(timeLeft(0, minute), "0m");
});

test("funding reads per interval, per year and by who pays", () => {
  assert.equal(formatFundingRate(0.000125), "+0.0125%");
  assert.equal(formatFundingRate(-0.00005), "-0.0050%");
  assert.equal(formatFundingRate(0), "0.0000%");
  // Hourly, as the contract's funding interval says: 8,760 payments a year.
  assert.equal(FUNDING_EVERY, "every hour");
  assert.equal(formatAnnualFunding(0.0000125), "+10.95%");
  assert.equal(fundingPayer(0.0001), "Longs pay shorts");
  assert.equal(fundingPayer(-0.0001), "Shorts pay longs");
  assert.equal(fundingPayer(0), "Nobody pays");
});

test("the countdown to funding rounds up and never goes below zero", () => {
  assert.equal(formatCountdown(42 * 60_000 + 5_000), "42:05");
  // A second and a bit left still reads as two seconds, so it reaches 00:00 on the payment.
  assert.equal(formatCountdown(1_200), "00:02");
  assert.equal(formatCountdown(3_665_000), "1:01:05");
  assert.equal(formatCountdown(-500), "00:00");
});

test("amounts, the day's range and the mark's premium read at a glance", () => {
  assert.equal(formatUsdCompact(2_140_000_000), "$2.14B");
  assert.equal(formatUsdCompact(450_200_000), "$450.2M");
  assert.equal(rangePosition({ last: 105, low_24h: 100, high_24h: 110 }), 0.5);
  // The last price can sit outside a range read earlier; the marker stays on the track.
  assert.equal(rangePosition({ last: 120, low_24h: 100, high_24h: 110 }), 1);
  assert.equal(rangePosition({ last: 100, low_24h: 100, high_24h: 100 }), 0.5);
  assert.ok(Math.abs(premium({ mark: 100.03, oracle: 100 }) - 0.0003) < 1e-12);
});
