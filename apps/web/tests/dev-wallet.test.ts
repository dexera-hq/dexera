import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCOUNTS, sign } from "../src/features/dev-wallet/accounts";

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
