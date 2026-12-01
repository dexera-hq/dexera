import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { drawn, INKS, inkOf, shapeOf, stroke } from "../src/features/wallets/engraving";
import { failureOf } from "../src/features/wallets/failures";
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
