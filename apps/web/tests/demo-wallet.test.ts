import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCOUNTS, sign } from "../src/features/wallets/demo/accounts";
import { readMessage } from "../src/features/wallets/demo/message";

test("the demo wallet has the accounts the local API simulates", () => {
  // The same list as DEMO in apps/api/src/mock/venue.rs.
  assert.deepEqual(
    ACCOUNTS.map(({ address }) => address),
    [
      "0x41adc4ea1e02f0ca37fabef8becdad2b6d5d98ea",
      "0xd2d8a759caf06cdf81955d0d3b0726ca7b628df7",
      "0x2602c49fc798fc8583628f6739778f26f3f248f6",
      "0xa7675f6328e69f7e21d50dcd63237e7f2010093e",
    ],
  );
  const signature = sign(ACCOUNTS[0]!, new TextEncoder().encode("hello"));
  assert.match(signature, /^0x[0-9a-f]{128}(1b|1c)$/);
});

test("the demo wallet sums up only the message it knows", () => {
  const text = [
    "https://dexera.example wants you to sign in with your Ethereum account:",
    "0x41AdC4eA1E02F0CA37fABEf8BeCdAD2B6D5d98eA",
    "",
    "Link this wallet to the Dexera account ada, to view its portfolio. This moves no funds.",
    "",
    "URI: https://dexera.example/dashboard/portfolio",
    "Version: 1",
    "Chain ID: 42161",
    "Issued At: 2026-12-01T09:24:39.081Z",
    "Expiration Time: 2026-12-01T09:29:39.081Z",
    "Resources:",
    "- urn:dexera:link-wallet:read-only",
  ].join("\n");
  assert.deepEqual(readMessage(text), {
    site: "dexera.example",
    username: "ada",
    network: "Arbitrum",
    minutes: 5,
  });
  // Anything else is shown whole.
  assert.equal(readMessage(text.replace("read-only", "trade")), null);
  assert.equal(readMessage("Send everything"), null);
});
