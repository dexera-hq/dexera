import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { API_ERRORS, type ErrorBody } from "@dexera/api-client";
import type { FollowEnd } from "../src/lib/follow";
import { followStream, type LiveStream, unstalled } from "../src/lib/live-stream";
import { RequestFailed } from "../src/lib/web-client";

type Event = { type: "tick"; at: number };
type Sent = Event | { type: "error"; error: ErrorBody };
const tick = (at: number): Event => ({ type: "tick", at });
const FAILED = API_ERRORS.portfolio_unavailable.error;

/**
 * Follows a stream that runs `streams`, one per opening, then stops. The clock stands still but
 * for what a stream spends (`lasts`) and waits, which are the times returned.
 */
async function follow(
  context: TestContext,
  streams: ((lasts: (ms: number) => void) => Iterable<Sent>)[],
  options: Partial<LiveStream<Event>> = {},
) {
  let now = 1_000_000;
  context.mock.method(Date, "now", () => now);
  context.mock.method(Math, "random", () => 0.5);
  const waits: number[] = [];
  context.mock.method(globalThis, "setTimeout", (done: () => void, ms: number) => {
    waits.push(ms);
    queueMicrotask(done);
    return 0;
  });
  const controller = new AbortController();
  const received: [number, boolean][] = [];
  const losses: unknown[] = [];
  let opened = 0;
  const end: FollowEnd = await followStream<Event>({
    signal: controller.signal,
    open: async function* () {
      const stream = streams[opened++];
      if (!stream) {
        controller.abort();
        return;
      }
      yield* stream((ms) => {
        now += ms;
      });
    },
    receive: (event, first) => {
      received.push([event.at, first]);
    },
    lost: (error) => losses.push(error),
    ...options,
  });
  context.mock.restoreAll();
  return { end, waits, received, losses, opened };
}

test("a stream that lasted opens again at once, however it ended, unless it said why", async (t) => {
  const ended = await follow(t, [
    function* (lasts) {
      yield tick(1);
      lasts(38_000);
      yield tick(2);
    },
    function* (lasts) {
      yield tick(3);
      lasts(38_000);
      throw new TypeError("network error");
    },
  ]);
  assert.deepEqual(ended.waits, []);
  assert.deepEqual(ended.losses, []);
  assert.deepEqual(ended.received, [
    [1, true],
    [2, false],
    [3, true],
  ]);
  assert.deepEqual(ended.end, { kind: "aborted" });

  const told = await follow(t, [
    function* (lasts) {
      yield tick(1);
      lasts(38_000);
      yield { type: "error", error: FAILED };
    },
  ]);
  assert.deepEqual(told.waits, [1_000]);
  assert.equal((told.losses[0] as RequestFailed).message, FAILED.message);
});

test("streams that fail or end at once wait longer and longer, until one works", async (t) => {
  const refuse = () => {
    throw new RequestFailed("Down.", 503);
  };
  const { waits, losses } = await follow(t, [refuse, refuse, () => [], () => [tick(1)], refuse]);
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 250, 1_000]);
  assert.equal(losses[2], undefined);
});

test("an event that cannot be taken counts as a lost stream", async (t) => {
  const broken = await follow(t, [() => [tick(1)]], {
    receive: () => {
      throw new Error("no");
    },
  });
  assert.deepEqual(broken.waits, [1_000]);
});

test("a refusal ends it, unless the caller keeps trying", async (t) => {
  const error = new RequestFailed("Unknown.", 404);
  const refuse = () => {
    throw error;
  };
  const { end, opened } = await follow(t, [refuse, refuse]);
  assert.deepEqual(end, { kind: "refused", error });
  assert.equal(opened, 1);
  const kept = await follow(t, [refuse, refuse], {
    final: (_): _ is RequestFailed => false,
  });
  assert.deepEqual(kept.end, { kind: "aborted" });
  assert.equal(kept.losses.length, 2);
});

test("a session that ended signs out, refused or said by the stream", async (t) => {
  const visited: string[] = [];
  const window = {
    location: {
      pathname: "/dashboard/terminal",
      search: "",
      assign: (to: string) => visited.push(to),
    },
  };
  Object.assign(globalThis, { window });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
  const refused = await follow(t, [
    () => {
      throw new RequestFailed("Sign in.", 401, "unauthenticated");
    },
  ]);
  const said = await follow(t, [
    () => [{ type: "error", error: { code: "unauthenticated", message: "Sign in." } }],
  ]);
  for (const { end, opened } of [refused, said]) {
    assert.deepEqual(end, { kind: "signed_out" });
    assert.equal(opened, 1);
  }
  // The page leaves once, however many requests find the session ended, through the route that
  // clears the refused cookie.
  assert.deepEqual(visited, ["/api/auth/expired?next=%2Fdashboard%2Fterminal"]);
});

test("a limit, refusing or said by the stream, is waited out", async (t) => {
  const refuse = () => {
    throw new RequestFailed("Slow down.", 429, "rate_limited", 20_000);
  };
  const told = {
    type: "error" as const,
    error: { code: "rate_limited" as const, message: "Elsewhere.", retry_after_seconds: 20 },
  };
  const { waits, losses } = await follow(t, [refuse, () => [tick(1), told]]);
  for (const wait of waits) assert.ok(wait >= 20_000, String(wait));
  assert.equal(losses.length, 2);
});

test("a caller can bound the wait, though not below the one a limit asks for", async (t) => {
  const refuse = (wait?: number) => () => {
    throw new RequestFailed("Down.", wait ? 429 : 503, wait ? "rate_limited" : undefined, wait);
  };
  const down = [refuse(), refuse(), refuse(), refuse(), refuse(), refuse(20_000)];
  const { waits } = await follow(t, down, { maxWaitMs: 4_000 });
  assert.deepEqual(waits.slice(0, 5), [1_000, 2_000, 4_000, 4_000, 4_000]);
  assert.ok((waits[5] ?? 0) >= 20_000);
});

/** What a connection lost without a word does: nothing, until it is aborted. */
const silence = (signal: AbortSignal) =>
  new Promise<never>((_, fail) => signal.addEventListener("abort", () => fail(signal.reason)));

test("a stream that falls silent is ended, and one the caller leaves goes with it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const how of ["stalls", "left"]) {
    const caller = new AbortController();
    let opened: AbortSignal | undefined;
    const events = unstalled(
      async function* (signal) {
        opened = signal;
        yield 1;
        yield 2;
        await silence(signal);
      },
      caller.signal,
      20_000,
    );
    assert.equal((await events.next()).value, 1);
    // The caller taking its time is not silence, and each event starts the wait anew.
    t.mock.timers.tick(60_000);
    assert.equal((await events.next()).value, 2);
    const ended = assert.rejects(events.next());
    await new Promise(setImmediate);
    t.mock.timers.tick(19_999);
    assert.equal(opened?.aborted, false);
    if (how === "left") caller.abort();
    else t.mock.timers.tick(1);
    await ended;
    assert.equal(opened?.aborted, true);
    assert.equal(caller.signal.aborted, how === "left");
  }
});
