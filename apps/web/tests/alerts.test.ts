import assert from "node:assert/strict";
import test from "node:test";
import { API_ALERT_METRICS, type Instrument } from "@dexera/api-client";
import {
  conditionText,
  delistingDetail,
  delistingTitle,
  describeAlert,
  expiryAt,
  expiryBounds,
  formatValue,
  isLapsed,
  levelField,
  levelProblem,
  levelReading,
  levelText,
  mentionTitle,
  metricOptionsFor,
  metricValue,
  notificationDetail,
  notificationTitle,
  parseLevel,
} from "../src/features/alerts/format";
import {
  type Controls,
  DEFAULT_CONTROLS,
  delivery,
  isFocused,
  parseControls,
  serializeControls,
  VOLUME,
} from "../src/lib/controls";
import { change24h, marketTitle } from "../src/lib/market-format";
import { keysOf, recordOf } from "../src/lib/records";
import { snap } from "../src/lib/scale";
import { sleep } from "../src/lib/sleep";
import {
  atTime,
  clockTime,
  DAY_MS,
  dayKey,
  fromDayKey,
  HOUR_MS,
  minutesOf,
  relativeTime,
  sameDay,
  shortAge,
  timeOf,
} from "../src/lib/time";

const btc: Instrument = {
  id: "BTC-PERP",
  base: "BTC",
  name: "Bitcoin",
  quote: "USDC",
  kind: "perpetual",
  price_decimals: 1,
  venue: "Simulated",
};

test("levels read like people type them", () => {
  assert.equal(parseLevel("50010"), 50_010);
  assert.equal(parseLevel("50,010.5"), 50_010.5);
  assert.equal(parseLevel("50.01k"), 50_010);
  assert.equal(parseLevel(" 1.2M "), 1_200_000);
  assert.equal(parseLevel("$2.5B"), 2_500_000_000);
  assert.equal(parseLevel("-5.5%"), -5.5);
  assert.equal(parseLevel("0"), 0);
  assert.equal(parseLevel(".5"), 0.5);
  for (const invalid of ["", "abc", "5k5", "1e3", "--1", "50.01.2"]) {
    assert.equal(parseLevel(invalid), null, invalid);
  }
});

test("stored levels fill the form in digits it reads back", () => {
  // A level the API accepts but JavaScript writes in exponent notation.
  for (const level of [5e-7, 1.25e-9, -3e-7, 50_010, 0.5, 1e21, 1.5e22]) {
    const text = levelField(level);
    assert.doesNotMatch(text, /e/i, text);
    assert.equal(Number(text), level, text);
  }
  assert.equal(levelField(5e-7), "0.0000005");
  assert.equal(parseLevel(levelField(1.25e-9)), 1.25e-9);
});

test("sleep leaves no listener on the signal it watches", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const listening = new Set<unknown>();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...args: Parameters<AbortSignal["addEventListener"]>) => {
    listening.add(args[1]);
    add(...args);
  };
  signal.removeEventListener = (...args: Parameters<AbortSignal["removeEventListener"]>) => {
    listening.delete(args[1]);
    remove(...args);
  };
  await sleep(1, signal);
  await sleep(1, signal);
  assert.equal(listening.size, 0);
  const waiting = sleep(60_000, signal);
  controller.abort();
  await waiting;
  // Once aborted, it resolves at once.
  await sleep(60_000, signal);
});

test("levels are held to the bounds the API exports for their metric", () => {
  const { price, change_24h, funding_rate, open_interest } = API_ALERT_METRICS;
  assert.equal(levelProblem("price", 50_010), null);
  assert.equal(levelProblem("price", 0), "Enter a price above zero.");
  assert.match(levelProblem("price", null) ?? "", /Enter a number/);
  assert.match(levelProblem("volume_24h", price.max + 1) ?? "", /too large/);
  assert.equal(levelProblem("change_24h", -5), null);
  assert.equal(levelProblem("change_24h", change_24h.min), null);
  assert.equal(
    levelProblem("change_24h", change_24h.min - 1),
    "Enter a change from -100% to 10,000%.",
  );
  assert.equal(levelProblem("funding_rate", 0), null);
  assert.equal(levelProblem("funding_rate", -0.01), null);
  assert.equal(levelProblem("funding_rate", funding_rate.max), null);
  assert.equal(
    levelProblem("funding_rate", funding_rate.max + 0.1),
    "Enter a funding rate from -10% to 10%.",
  );
  assert.ok(levelProblem("funding_rate", funding_rate.min - 0.1));
  assert.equal(levelProblem("open_interest", 2_500_000_000), null);
  assert.equal(levelProblem("open_interest", 0), "Enter an open interest above zero.");
  assert.match(levelProblem("open_interest", open_interest.max + 1) ?? "", /too large/);
});

test("a typed level reads back where its digits alone could mislead", () => {
  assert.equal(levelReading("funding_rate", 0.01, btc), "+0.0100% every hour, +87.60% a year");
  assert.equal(levelReading("open_interest", parseLevel("$2.5b"), btc), "$2.5B");
  assert.equal(levelReading("volume_24h", parseLevel("12k"), btc), "12K BTC");
  // Nothing to add to a price or a change, nor to a level the form refuses.
  assert.equal(levelReading("price", 50_010, btc), null);
  assert.equal(levelReading("change_24h", 5, btc), null);
  assert.equal(levelReading("funding_rate", 12, btc), null);
  assert.equal(levelReading("open_interest", null, btc), null);
  // The current value starts the field at the precision it shows, never in exponent notation.
  assert.equal(levelText("funding_rate", 0.00125, 1), "0.0013");
  assert.equal(levelText("funding_rate", -0.00004, 1), "0");
  assert.equal(levelText("open_interest", 2_140_000_000.4, 1), "2140000000");
});

test("alerts and notifications read as sentences", () => {
  const alert = {
    instrument: "BTC-PERP",
    metric: "price",
    condition: "crossing_up",
    level: 50_010,
  } as const;
  assert.equal(conditionText(alert, btc), "Crossing up 50,010.0");
  assert.equal(describeAlert(alert, btc), "BTC-PERP crosses above 50,010.0");
  assert.equal(notificationTitle(alert, btc), "BTC-PERP crossed above 50,010.0");
  const change = { ...alert, metric: "change_24h", condition: "above", level: 5 } as const;
  assert.equal(describeAlert(change, btc), "BTC-PERP 24h change is above +5.00%");
  const funding = { ...alert, metric: "funding_rate", condition: "below", level: -0.01 } as const;
  assert.equal(describeAlert(funding, btc), "BTC-PERP funding rate is below -0.0100%");
  const oi = {
    ...alert,
    metric: "open_interest",
    condition: "above",
    level: 2_500_000_000,
  } as const;
  assert.equal(describeAlert(oi, btc), "BTC-PERP open interest is above $2.5B");
  assert.equal(formatValue("volume_24h", 12_345, btc), "12.35K BTC");
  // Without the catalog, prices keep two decimals and volumes their number.
  assert.equal(formatValue("price", 1.5, undefined), "1.50");
  const fired = { ...alert, value: 50_012.5 } as const;
  assert.equal(notificationDetail({ ...fired, message: null }, btc), "Price at 50,012.5");
  assert.equal(notificationDetail({ ...fired, message: "Take profit" }, btc), "Take profit");
  // A delisting names the market and the waiting alert, never the person's message.
  assert.equal(delistingTitle(alert), "BTC-PERP was delisted");
  assert.equal(
    delistingDetail(alert, btc),
    "Your alert “BTC-PERP crosses above 50,010.0” can’t trigger until it’s listed again.",
  );
  assert.equal(
    mentionTitle({ author: { name: "maya_chen" }, room_name: "Lobby" }),
    "maya_chen mentioned you in Lobby",
  );
});

test("times read relative to now", () => {
  const now = 1_800_000_000_000;
  assert.equal(relativeTime(now + 3 * DAY_MS, now), "in 3 days");
  assert.equal(relativeTime(now - 2 * HOUR_MS, now), "2 hours ago");
  assert.equal(relativeTime(now - 5_000, now), "just now");
  assert.equal(relativeTime(now - 45_000, now), "1 minute ago");
  assert.equal(shortAge(now - 90_000, now), "1m");
  assert.equal(shortAge(now - 5 * HOUR_MS, now), "5h");
  assert.equal(shortAge(now + 1_000, now), "now");
});

test("an expiration is the picked day at the picked time", () => {
  const day = new Date(2026, 9, 12, 9, 15);
  assert.equal(atTime(day, "14:30"), new Date(2026, 9, 12, 14, 30).getTime());
  assert.equal(timeOf(new Date(2026, 9, 12, 9, 5).getTime()), "09:05");
  assert.ok(sameDay(day.getTime(), new Date(2026, 9, 12, 23, 59).getTime()));
  assert.ok(!sameDay(day.getTime(), new Date(2026, 9, 13).getTime()));
  assert.ok(sameDay(day, new Date(2026, 9, 12).getTime()));
  assert.ok(!sameDay(day, undefined));
});

test("times of day and days have one text form each", () => {
  assert.equal(clockTime(14 * 60 + 5), "14:05");
  assert.equal(minutesOf("14:05"), 14 * 60 + 5);
  assert.equal(minutesOf("soon"), 0);
  assert.equal(clockTime(minutesOf("00:00")), "00:00");
  const day = new Date(2026, 0, 9);
  assert.equal(dayKey(day), "2026-01-09");
  assert.equal(fromDayKey(dayKey(day)).getTime(), day.getTime());
});

test("the form offers expirations from the next 5 minute mark a minute ahead to the limit", () => {
  const at = (h: number, m: number, sec = 0) => new Date(2026, 9, 12, h, m, sec).getTime();
  assert.equal(expiryBounds(at(9, 11), 5, 365).first, at(9, 15));
  assert.equal(expiryBounds(at(9, 14, 30), 5, 365).first, at(9, 20));
  assert.equal(expiryBounds(at(23, 58), 5, 365).first, new Date(2026, 9, 13, 0, 0).getTime());
  const bounds = expiryBounds(at(9, 11), 5, 1);
  assert.equal(bounds.last, new Date(2026, 9, 13, 9, 10).getTime());
  // A picked time outside them moves to the nearest one offered.
  const today = new Date(2026, 9, 12);
  assert.equal(expiryAt(today, "08:00", bounds), at(9, 15));
  assert.equal(expiryAt(today, "18:30", bounds), at(18, 30));
  assert.equal(expiryAt(new Date(2026, 9, 13), "23:00", bounds), bounds.last);
});

test("an alert whose expiration passed must get a new one", () => {
  const now = 1_800_000_000_000;
  assert.equal(isLapsed({ expires_at: now }, now), true);
  assert.equal(isLapsed({ expires_at: now + 1 }, now), false);
  assert.equal(isLapsed({ expires_at: null }, now), false);
});

test("the form reads each metric from the ticker as the API does", () => {
  const ticker = {
    time_ms: 0,
    last: 105,
    open_24h: 100,
    high_24h: 110,
    low_24h: 95,
    volume_24h: 1_234,
    perpetual: {
      mark: 105.1,
      oracle: 105,
      funding_rate: 0.000125,
      next_funding_ms: 1_800_000,
      open_interest: 2_140_000_000,
      max_leverage: 40,
    },
  };
  assert.equal(metricValue("price", ticker), 105);
  assert.ok(Math.abs((metricValue("change_24h", ticker) ?? 0) - 5) < 1e-9);
  assert.equal(metricValue("volume_24h", ticker), 1_234);
  assert.ok(Math.abs((metricValue("funding_rate", ticker) ?? 0) - 0.0125) < 1e-9);
  assert.equal(metricValue("open_interest", ticker), 2_140_000_000);
  const { perpetual: _, ...spotTicker } = ticker;
  assert.equal(metricValue("funding_rate", spotTicker), null);
  assert.equal(metricValue("open_interest", spotTicker), null);
  assert.ok(Math.abs(change24h(ticker) - 0.05) < 1e-9);

  // Spot instruments hide perpetual-only alert metrics.
  const spot: Instrument = { ...btc, id: "BTC-USDC", kind: "spot" };
  assert.deepEqual(
    metricOptionsFor(spot).map((option) => option.value),
    ["price", "change_24h", "volume_24h"],
  );
  assert.deepEqual(
    metricOptionsFor(btc).map((option) => option.value),
    ["price", "change_24h", "volume_24h", "funding_rate", "open_interest"],
  );
});

test("markets read from the catalog, or from their id until it loads", () => {
  assert.equal(marketTitle("BTC-PERP", btc), "BTC perpetual");
  assert.equal(marketTitle("BTC-PERP", undefined), "BTC-PERP");
});

test("scales snap to their steps and records follow their keys", () => {
  const scale = { min: 5, max: 120, step: 5 };
  assert.equal(snap(62, scale), 60);
  assert.equal(snap(63, scale), 65);
  assert.equal(snap(-10, scale), 5);
  assert.equal(snap(500, scale), 120);
  assert.deepEqual(keysOf({ b: 1, a: 2 }), ["b", "a"]);
  assert.deepEqual(
    recordOf(["x", "y"], (key, index) => `${key}${index}`),
    { x: "x0", y: "y1" },
  );
});

test("control center settings survive the cookie and refuse malformed values", () => {
  const controls: Controls = {
    focus: { preset: "backtest", until: 1_800_000_000_000 },
    notifications: false,
    kinds: { alert: true, mention: false, delisting: true },
    streaming: true,
    volume: 72,
    deafened: true,
  };
  assert.deepEqual(parseControls(serializeControls(controls)), controls);
  assert.deepEqual(parseControls(serializeControls(DEFAULT_CONTROLS)), DEFAULT_CONTROLS);
  assert.deepEqual(parseControls(undefined), DEFAULT_CONTROLS);
  assert.deepEqual(parseControls("2.silent_1800000000000.1.111.1.50"), DEFAULT_CONTROLS, "older");
  const odd = parseControls("3.nap_1800000000000.1.1.0.999");
  assert.equal(odd.focus, null, "unknown preset");
  assert.equal(parseControls("3.session_soon.1.11.0.50.0").focus, null, "unknown time");
  assert.equal(odd.notifications, true);
  assert.equal(odd.volume, VOLUME.max);
  assert.deepEqual(
    odd.kinds,
    { alert: true, mention: true, delisting: true },
    "a missing kind is on",
  );
  // A cookie written before delistings had a setting keeps the others and turns them on.
  assert.deepEqual(parseControls("3.off.1.10.0.60.0").kinds, {
    alert: true,
    mention: false,
    delisting: true,
  });
  assert.equal(odd.deafened, false);
  assert.equal(parseControls("3.off.1.11.0.-5.0").volume, VOLUME.min);
  assert.equal(parseControls("3.off.1.11.0.4.1.x").deafened, true, "a trailing field is ignored");
});

test("kinds, focus, the pause and deafening decide how a notification arrives", () => {
  const now = 1_800_000_000_000;
  const all = { shown: true, toast: true, chime: true };
  assert.deepEqual(delivery(DEFAULT_CONTROLS, "mention", now), all);
  // A kind turned off shows nowhere.
  const noMentions = {
    ...DEFAULT_CONTROLS,
    kinds: { alert: true, mention: false, delisting: true },
  };
  assert.deepEqual(delivery(noMentions, "mention", now), {
    shown: false,
    toast: false,
    chime: false,
  });
  assert.deepEqual(delivery(noMentions, "alert", now), all);
  // Paused, focused or silent: still shown in the notification center.
  const quiet = { shown: true, toast: false, chime: false };
  assert.deepEqual(delivery({ ...DEFAULT_CONTROLS, notifications: false }, "alert", now), quiet);
  const focused = { ...DEFAULT_CONTROLS, focus: { preset: "session", until: now + 1 } } as const;
  assert.equal(isFocused(focused, now), true);
  assert.deepEqual(delivery(focused, "alert", now), quiet);
  assert.deepEqual(delivery({ ...DEFAULT_CONTROLS, deafened: true }, "alert", now), {
    ...all,
    chime: false,
  });
  assert.deepEqual(delivery({ ...DEFAULT_CONTROLS, volume: 0 }, "alert", now), {
    ...all,
    chime: false,
  });
  // A session that has ended holds nothing.
  const ended = { ...focused, focus: { preset: "session", until: now } } as const;
  assert.equal(isFocused(ended, now), false);
  assert.deepEqual(delivery(ended, "alert", now), all);
});
