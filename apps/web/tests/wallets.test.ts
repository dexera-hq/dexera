import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { drawn, INKS, inkOf, shapeOf, stroke } from "../src/features/wallets/engraving";
import { failureOf } from "../src/features/wallets/failures";
import {
  aggregateMargin,
  filterHoldings,
  formatQuantity,
  formatUsd,
  marginTone,
  orderBadgeLabel,
  priceLinesFor,
} from "../src/features/wallets/positions-model";
import { WalletProblem } from "../src/features/wallets/problems";
import {
  announced,
  type Connector,
  type Provider,
  plainName,
  requestAccounts,
  requestChain,
  requestSignature,
  shortAddress,
  withAnnounced,
} from "../src/features/wallets/provider";
import { RequestFailed } from "../src/lib/web-client";

const uuid = "350670db-19fa-4704-a166-e52e178b59d2";
const icon = "data:image/png;base64,AAAA";
const provider = (answer: (method: string) => unknown): Provider => ({
  request: async ({ method }) => answer(method),
});
const refusing = (code: unknown) =>
  provider(() => {
    throw Object.assign(new Error("no"), { code });
  });
const announce = (info: object, from: unknown = provider(() => null)) =>
  announced({ info: { uuid, name: "Fake", icon, ...info }, provider: from });

test("an announcement is checked before it is shown", () => {
  assert.equal(announce({})?.icon, icon);
  for (const detail of [null, 3, {}, { info: {} }]) assert.equal(announced(detail), null);
  assert.equal(announce({ uuid: "x" }), null);
  assert.equal(announce({ name: " \u0000\n" }), null);
  assert.equal(announce({}, {}), null);
  assert.equal(announce({ name: "A‮B\nC" })?.name, "A B C");
  for (const bad of [
    "https://evil.example/a.png",
    "javascript:alert(1)",
    "data:text/html,<script>",
    "data:image/png-ish,x",
    `data:image/png;base64,${"A".repeat(200_000)}`,
  ]) {
    assert.equal(announce({ icon: bad })?.icon, undefined, bad.slice(0));
  }
});

test("a wallet posing as another takes both out, for good", () => {
  const real = announce({}) as Connector;
  const posing = announce({}) as Connector;
  let known = withAnnounced(new Map(), real);
  assert.equal(withAnnounced(known, real), known, "announcing again changes nothing");
  known = withAnnounced(known, posing);
  assert.equal(known.get(uuid), null);
  assert.equal(withAnnounced(known, real).get(uuid), null);
});

test("answers are checked, and a locked wallet shares nothing", async () => {
  const address = `0x${"ab".repeat(20)}`;
  const upper = `0x${"AB".repeat(20)}`;
  assert.deepEqual(await requestAccounts(provider(() => [address, upper, 3, "0x1"])), [upper]);
  for (const answer of [[], null, ["x"], "0x"]) {
    await assert.rejects(
      requestAccounts(provider(() => answer)),
      (error) => error instanceof WalletProblem && error.problem === "unauthorized",
    );
  }
  assert.equal(await requestChain(provider(() => "0xa4b1")), 42_161);
  for (const answer of ["0x0", 1, null, `0x${"f".repeat(20)}`]) {
    await assert.rejects(requestChain(provider(() => answer)), WalletProblem);
  }
  for (const answer of [null, "signed", {}]) {
    await assert.rejects(
      requestSignature(
        provider(() => answer),
        "m",
        address,
      ),
    );
  }
});

test("the message is asked for as the bytes of its text", async () => {
  let asked: readonly string[] | undefined;
  const signing: Provider = {
    request: async ({ params }) => {
      asked = params;
      return "0xabcd";
    },
  };
  await requestSignature(signing, "é\n", "0x1");
  assert.deepEqual(asked, ["0xc3a90a", "0x1"]);
});

test("every refusal a wallet can give is said", async () => {
  const titles = new Set<string>();
  for (const code of [4001, 4100, -32002, 4200, 4900, -32603, undefined]) {
    const failure = await requestAccounts(refusing(code)).then(
      () => null,
      (error) => failureOf(error, "Fake"),
    );
    assert.ok(failure?.hint, String(code));
    titles.add(failure.title);
  }
  assert.equal(titles.size, 6);
  for (const code of [
    "wallet_mismatch",
    "wallet_challenge_expired",
    "contract_wallet",
    "wallet_limit_reached",
    "invalid_signature",
  ] as const) {
    assert.ok(failureOf(new RequestFailed("x", 400, code), "Fake"), code);
  }
  assert.equal(failureOf(new RequestFailed("x", 503, "unavailable"), "Fake"), null);
});

test("nothing in the app asks a wallet for anything but an address, a chain and a signature", () => {
  const root = new URL("../src/", import.meta.url);
  const asked = new Set<string>();
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(new URL(file, root), "utf8");
    for (const [method] of source.matchAll(/\b(?:eth|personal|wallet)_[a-z]+[A-Z]?\w*/g)) {
      if (/^(?:eth|personal)_|^wallet_[a-z]+[A-Z]/.test(method)) asked.add(method);
    }
  }
  assert.deepEqual([...asked].sort(), ["eth_chainId", "eth_requestAccounts", "personal_sign"]);
});

test("names and addresses are shortened for people", () => {
  assert.equal(plainName("  My\twallet "), "My wallet");
  assert.equal(plainName("😀".repeat(50)), "😀".repeat(40));
  assert.equal(plainName(null), "");
  assert.equal(shortAddress(`0x1234${"0".repeat(32)}abcd`), "0x1234…abcd");
});

test("an engraving is the same every time, differs between wallets and lies flat when unformed", () => {
  const one = drawn(shapeOf("0x1234...abcd", 1));
  assert.equal(one, drawn(shapeOf("0x1234...abcd", 1)));
  assert.equal(one, drawn(shapeOf("0x1234...ABCD", 1)));
  assert.notEqual(one, drawn(shapeOf("0x1234...abce", 1)));
  assert.equal(drawn(shapeOf("a", 0)), drawn(shapeOf("b", 0)));
  for (const seed of ["", "a", "0x1234...abcd"]) {
    assert.ok(inkOf(seed) >= 1 && inkOf(seed) <= INKS);
    assert.doesNotMatch(drawn(shapeOf(seed, 1)) + stroke(seed), /NaN|Infinity/);
  }
});

test("wallet positions and open orders map cleanly into chart price lines for the active market", () => {
  const walletA = "01950000-0000-7000-8000-000000000001";
  const walletB = "01950000-0000-7000-8000-000000000002";
  const positions = [
    {
      wallet_id: walletA,
      wallet_name: "Main",
      market: "BTC-PERP",
      side: "long" as const,
      quantity: "0.2500",
      notional: "25000.00",
      entry_price: "98000.00",
      mark_price: "100000.00",
      liquidation_price: "89000.00",
      leverage: 10,
      isolated: false,
      margin_used: "2500.00",
      unrealized_pnl: "500.00",
      roe_pct: 20,
      funding_since_open: "-5.00",
    },
    {
      wallet_id: walletB,
      wallet_name: "Alt",
      market: "ETH-PERP",
      side: "short" as const,
      quantity: "2.0000",
      notional: "6000.00",
      entry_price: "3000.00",
      mark_price: "2950.00",
      liquidation_price: "3300.00",
      leverage: 5,
      isolated: true,
      margin_used: "1200.00",
      unrealized_pnl: "100.00",
      roe_pct: 8.33,
      funding_since_open: null,
    },
  ];
  const orders = [
    {
      wallet_id: walletA,
      wallet_name: "Main",
      id: "1",
      market: "BTC-PERP",
      side: "sell" as const,
      kind: "take_profit" as const,
      price: "104000.00",
      trigger_price: "104000.00",
      quantity: "0.2500",
      reduce_only: true,
      placed_at_ms: 1_800_000_000_000,
    },
    {
      wallet_id: walletA,
      wallet_name: "Main",
      id: "2",
      market: "BTC-PERP",
      side: "sell" as const,
      kind: "stop" as const,
      price: "95000.00",
      trigger_price: "95100.00",
      quantity: "0.2500",
      reduce_only: true,
      placed_at_ms: 1_800_000_000_000,
    },
    {
      wallet_id: walletA,
      wallet_name: "Main",
      id: "3",
      market: "BTC-PERP",
      side: "buy" as const,
      kind: "limit" as const,
      price: "96000.00",
      trigger_price: null,
      quantity: "0.1000",
      reduce_only: false,
      placed_at_ms: 1_800_000_000_000,
    },
    {
      wallet_id: walletB,
      wallet_name: "Alt",
      id: "4",
      market: "ETH-PERP",
      side: "buy" as const,
      kind: "limit" as const,
      price: "2800.00",
      trigger_price: null,
      quantity: "1.0000",
      reduce_only: false,
      placed_at_ms: 1_800_000_000_000,
    },
  ];

  const btcLines = priceLinesFor("BTC-PERP", positions, orders);
  assert.deepEqual(
    btcLines.map(({ price, label, tone, dashed }) => ({ price, label, tone, dashed })),
    [
      { price: 98000, label: "Long 10x · +$500.00", tone: "up", dashed: false },
      { price: 89000, label: "Liq.", tone: "warning", dashed: true },
      { price: 104000, label: "TP · 0.25", tone: "up", dashed: true },
      { price: 95100, label: "SL · 0.25", tone: "down", dashed: true },
      { price: 96000, label: "Limit Buy · 0.1", tone: "up", dashed: true },
    ],
  );
  assert.equal(priceLinesFor("SOL-PERP", positions, orders).length, 0);
  assert.equal(orderBadgeLabel(orders[0]!), "TP Sell");
  assert.equal(orderBadgeLabel(orders[1]!), "SL Sell");
  assert.equal(orderBadgeLabel(orders[2]!), "Limit Buy");
  assert.equal(formatQuantity("0.2500"), "0.25");
  assert.equal(formatQuantity("10.00"), "10");
  assert.equal(formatUsd("-12.50", { signed: true }), "-$12.50");
  assert.equal(formatUsd("12.50", { signed: true }), "+$12.50");
});

test("margin health aggregates across linked wallets and classifies ratio tones", () => {
  const walletA = {
    wallet_id: "01950000-0000-7000-8000-000000000001",
    wallet_name: "Main",
    account_value: "10000.00",
    margin_used: "2500.00",
    total_notional: "20000.00",
    withdrawable: "7500.00",
    margin_ratio_pct: 25,
    account_leverage: 2,
    as_of_ms: 1000,
  };
  const walletB = {
    wallet_id: "01950000-0000-7000-8000-000000000002",
    wallet_name: "Alt",
    account_value: "10000.00",
    margin_used: "5500.00",
    total_notional: "30000.00",
    withdrawable: "4500.00",
    margin_ratio_pct: 55,
    account_leverage: 3,
    as_of_ms: 2000,
  };
  assert.equal(aggregateMargin([]), null);
  const total = aggregateMargin([walletA, walletB]);
  assert.deepEqual(total, {
    accountValue: 20000,
    marginUsed: 8000,
    totalNotional: 50000,
    withdrawable: 12000,
    marginRatioPct: 40,
    accountLeverage: 2.5,
    asOfMs: 2000,
  });
  assert.equal(marginTone(null), "neutral");
  assert.equal(marginTone(25), "success");
  assert.equal(marginTone(55), "warning");
  assert.equal(marginTone(80), "danger");

  const filtered = filterHoldings(
    {
      wallets: [walletA, walletB],
      positions: [],
      orders: [],
      source: "simulated",
      as_of_ms: 2000,
    },
    walletB.wallet_id,
  );
  assert.equal(filtered.wallets.length, 1);
  assert.equal(filtered.wallets[0]?.wallet_id, walletB.wallet_id);
});
