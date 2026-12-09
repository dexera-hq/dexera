import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { type Checks, followChecks } from "../src/lib/checks";
import type { FollowEnd } from "../src/lib/follow";
import { RequestFailed } from "../src/lib/web-client";

const VISIBLE_MS = 15_000;
const HIDDEN_MS = 60_000;

/** A tab whose visibility the test sets, and whose focus it can fire. */
function tab(context: TestContext) {
  const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  page.visibilityState = "visible";
  const window = new EventTarget();
  // Node has neither, so each test defines them and takes them away after.
  const globals = globalThis as { document?: unknown; window?: unknown };
  globals.document = page;
  globals.window = window;
  context.after(() => {
    delete globals.document;
    delete globals.window;
  });
  return {
    hide: () => {
      page.visibilityState = "hidden";
    },
    focus: () => {
      window.dispatchEvent(new Event("focus"));
    },
  };
}

/**
 * Follows checks that each run one of `outcomes` in turn (a throw for an error, nothing for a check
 * that worked), then aborts. Waits pass at once and are returned.
 */
async function follow(
  context: TestContext,
  outcomes: ((during: ReturnType<typeof tab>) => unknown)[],
  options: Partial<Checks> = {},
) {
  const during = tab(context);
  context.mock.method(Math, "random", () => 0.5);
  const waits: number[] = [];
  context.mock.method(globalThis, "setTimeout", (done: () => void, ms: number) => {
    waits.push(ms);
    queueMicrotask(done);
    return 0;
  });
  const controller = new AbortController();
  const log: string[] = [];
  let checks = 0;
  const end: FollowEnd = await followChecks({
    signal: controller.signal,
    visibleMs: VISIBLE_MS,
    hiddenMs: HIDDEN_MS,
    check: async () => {
      const outcome = outcomes[checks++];
      if (!outcome) {
        // Ends here, as leaving the page does: an aborted check counts for nothing.
        controller.abort();
        throw new DOMException("Left the page.", "AbortError");
      }
      const error = outcome(during);
      if (error) throw error;
    },
    passed: () => log.push("passed"),
    failed: (error) => log.push(`failed ${(error as RequestFailed).status}`),
    ...options,
  });
  return { end, waits, log };
}

const works = () => undefined;
const failing = (status: number) => () => new RequestFailed("Alerts are unavailable.", status);
const limited = () => new RequestFailed("Too many checks.", 429, "rate_limited", 2_000);

test("checks come every visible interval while shown, and every hidden one while not", async (t) => {
  const { end, waits, log } = await follow(t, [
    works,
    (during) => {
      during.hide();
    },
  ]);
  assert.deepEqual(end, { kind: "aborted" });
  // Up to a quarter more, so tabs do not come back together.
  assert.deepEqual(waits, [VISIBLE_MS * 1.125, HIDDEN_MS * 1.125]);
  assert.deepEqual(log, ["passed", "passed"]);
});

test("a failed check backs off, and one that works brings the interval back", async (t) => {
  const { end, waits, log } = await follow(t, [failing(503), failing(503), works]);
  assert.deepEqual(end, { kind: "aborted" });
  assert.deepEqual(waits, [1_000, 2_000, VISIBLE_MS * 1.125]);
  assert.deepEqual(log, ["failed 503", "failed 503", "passed"]);
});

test("a refusal ends checking, before or after a check worked, but a limit does not", async (t) => {
  const first = await follow(t, [failing(404), works]);
  assert.equal(first.end.kind, "refused");
  assert.deepEqual(first.log, []);
  const later = await follow(t, [works, failing(403)]);
  assert.equal(later.end.kind, "refused");
  assert.deepEqual(later.log, ["passed"]);
  const slowed = await follow(t, [limited, works]);
  assert.deepEqual(slowed.end, { kind: "aborted" });
  assert.deepEqual(slowed.log, ["failed 429", "passed"]);
  // At least as long as the limit asked, within the jitter.
  assert.equal(slowed.waits[0], 2_000 * 1.125);
});

test("a tab focused while it checks checks again at once", async (t) => {
  const { waits, log } = await follow(t, [(during) => during.focus(), works]);
  // No wait after the focused check; the second waits its interval.
  assert.deepEqual(waits, [VISIBLE_MS * 1.125]);
  assert.deepEqual(log, ["passed", "passed"]);
});
