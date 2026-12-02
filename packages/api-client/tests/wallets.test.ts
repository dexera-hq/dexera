import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  getWalletPositions,
  isWalletHoldingsSnapshot,
  type WalletHoldingsSnapshot,
} from "../src/index";

const token = "t".repeat(43);

const snapshot: WalletHoldingsSnapshot = {
  wallets: [
    {
      wallet_id: "01950000-0000-7000-8000-000000000001",
      wallet_name: "Primary",
      account_value: "12500.00",
      margin_used: "2500.00",
      total_notional: "25000.00",
      withdrawable: "10000.00",
      margin_ratio_pct: 20,
      account_leverage: 2,
      as_of_ms: 1_800_000_000_000,
    },
  ],
  positions: [
    {
      wallet_id: "01950000-0000-7000-8000-000000000001",
      wallet_name: "Primary",
      market: "BTC-PERP",
      side: "long",
      quantity: "0.250000",
      notional: "25000.00",
      entry_price: "98000.00000000",
      mark_price: "100000.00000000",
      liquidation_price: "89000.00000000",
      leverage: 10,
      isolated: false,
      margin_used: "2500.00",
      unrealized_pnl: "500.00",
      roe_pct: 20,
      funding_since_open: "-12.50",
    },
  ],
  orders: [
    {
      wallet_id: "01950000-0000-7000-8000-000000000001",
      wallet_name: "Primary",
      id: "1001",
      market: "BTC-PERP",
      side: "sell",
      kind: "take_profit",
      price: "104000.00000000",
      trigger_price: "104000.00000000",
      quantity: "0.250000",
      reduce_only: true,
      placed_at_ms: 1_800_000_000_000,
    },
  ],
  source: "hyperliquid",
  as_of_ms: 1_800_000_000_000,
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

test("wallet holdings snapshots validate enriched positions, orders and margin health", async () => {
  assert.ok(isWalletHoldingsSnapshot(snapshot));
  assert.ok(
    isWalletHoldingsSnapshot({
      wallets: [],
      positions: [],
      orders: [],
      source: null,
      as_of_ms: null,
    }),
  );
  assert.ok(
    !isWalletHoldingsSnapshot({
      ...snapshot,
      orders: [{ ...snapshot.orders[0], kind: "market" }],
    }),
  );
  assert.ok(
    !isWalletHoldingsSnapshot({
      ...snapshot,
      orders: [{ ...snapshot.orders[0], side: "hold" }],
    }),
  );
  assert.ok(
    !isWalletHoldingsSnapshot({
      ...snapshot,
      orders: [{ ...snapshot.orders[0], price: "104000.00" }],
    }),
  );
  assert.ok(
    !isWalletHoldingsSnapshot({
      ...snapshot,
      wallets: [{ ...snapshot.wallets[0], wallet_id: "not-a-uuid" }],
    }),
  );

  const seen: Request[] = [];
  const res = await getWalletPositions(transport(200, snapshot, seen), token);
  assert.equal(res.ok, true);
  if (res.ok) assert.deepEqual(res.data, snapshot);
  assert.equal(seen[0]?.method, "GET");
  assert.equal(new URL(seen[0]!.url).pathname, "/v1/wallets/positions");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${token}`);

  const error = { code: "unavailable", message: "Wallets are unavailable." };
  assert.deepEqual(await getWalletPositions(transport(503, { error }), token), {
    ok: false,
    status: 503,
    error,
  });

  await assert.rejects(
    getWalletPositions(transport(200, { wallets: "bad" }), token),
    ApiUnavailableError,
  );
});
