import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  getWatchlistQuotes,
  getWatchlists,
  isWatchlistQuotes,
  isWatchlists,
  putWatchlists,
} from "../src/index";

const token = "t".repeat(43);
const doc = {
  revision: 1,
  lists: [{ id: "favorites", name: "Favorites", instruments: ["BTC-PERP"] }],
};
function transport(status: number, data: unknown, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    fetch: async (request) => {
      seen.push(request);
      return Response.json(data, { status });
    },
  };
}

test("watchlists validate bounded wire shapes and preserve authenticated request bodies", async () => {
  assert.ok(isWatchlists(doc));
  assert.ok(!isWatchlists({ ...doc, revision: -1 }));
  assert.ok(!isWatchlists({ ...doc, owner_id: "other" }));
  assert.ok(!isWatchlists({ ...doc, lists: [{ ...doc.lists[0], instruments: ["bad"] }] }));
  assert.ok(!isWatchlists({ ...doc, lists: Array(11).fill(doc.lists[0]) }));
  const seen: Request[] = [];
  const api = transport(200, doc, seen);
  assert.ok((await getWatchlists(api, token)).ok);
  assert.ok((await putWatchlists(api, token, doc)).ok);
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${token}`);
  assert.equal(seen[1]?.method, "PUT");
  assert.deepEqual(await seen[1]!.json(), doc);
  await assert.rejects(
    getWatchlists(transport(200, { ...doc, revision: -1 }), token),
    ApiUnavailableError,
  );
});

test("watchlist prices use one batch path and documented conflicts pass through", async () => {
  const seen: Request[] = [];
  const prices = {
    source: "hyperliquid",
    quotes: [{ instrument: "BTC-PERP", time_ms: 1800000000000, last: 125, change_24h: 0.25 }],
  };
  assert.ok(isWatchlistQuotes(prices));
  assert.ok(!isWatchlistQuotes({ ...prices, source: "untrusted" }));
  assert.ok((await getWatchlistQuotes(transport(200, prices, seen), token, "favorites")).ok);
  assert.equal(new URL(seen[0]!.url).pathname, "/v1/watchlists/quotes");
  assert.equal(new URL(seen[0]!.url).searchParams.get("list"), "favorites");
  const error = { code: "watchlist_conflict", message: "Reload watchlists." };
  assert.deepEqual(await putWatchlists(transport(409, { error }), token, doc), {
    ok: false,
    status: 409,
    error,
  });
});
