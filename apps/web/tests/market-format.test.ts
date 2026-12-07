import assert from "node:assert/strict";
import test from "node:test";
import {
  FUNDING_EVERY,
  formatAnnualFunding,
  formatCountdown,
  formatFundingRate,
  formatUsdCompact,
  fundingPayer,
  premium,
  rangePosition,
} from "../src/lib/market-format";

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
