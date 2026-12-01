import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deleteJournalEntry,
  getJournal,
  getJournalEntry,
  isJournalDraft,
  isJournalPage,
  putJournalEntry,
} from "../src/index";

const token = "t".repeat(43);
const trade = { wallet_id: "10000000-0000-4000-8000-000000000001", trade_number: 3 };
const draft = { version: null, notes: "Wait for confirmation", tags: ["Review"] };
test("journal guards reject forged fields and client requests preserve private version checks", async () => {
  assert(isJournalDraft(draft));
  assert(!isJournalDraft({ ...draft, trade: { net_pnl: "1.00" } }));
  assert(!isJournalDraft({ ...draft, notes: "x".repeat(2001) }));
  assert(isJournalPage({ entries: [] }));
  const seen: Request[] = [];
  const transport = {
    baseUrl: "https://api.example",
    fetch: async (request: Request) => {
      seen.push(request);
      return new Response(
        JSON.stringify({ error: { code: "journal_conflict", message: "Reload it." } }),
        { status: 409, headers: { "content-type": "application/json" } },
      );
    },
  };
  const saved = await putJournalEntry(transport, token, trade, draft);
  assert(!saved.ok && saved.status === 409 && saved.error.code === "journal_conflict");
  assert.equal(new URL(seen[0]!.url).pathname, `/v1/journal/${trade.wallet_id}/3`);
  assert.equal(seen[0]!.headers.get("authorization"), `Bearer ${token}`);
  assert.deepEqual(await seen[0]!.json(), draft);
  const version = { version: "20000000-0000-4000-8000-000000000001" };
  const deleted = await deleteJournalEntry(
    {
      baseUrl: "https://api.example",
      fetch: async (request: Request) => {
        assert.equal(request.method, "DELETE");
        assert.deepEqual(await request.json(), version);
        return new Response(null, { status: 204 });
      },
    },
    token,
    trade,
    version,
  );
  assert(deleted.ok);
});
test("empty journal and absent reviews use validated responses", async () => {
  const transport = {
    baseUrl: "https://api.example",
    fetch: async (request: Request) =>
      new Response(
        JSON.stringify(
          new URL(request.url).pathname === "/v1/journal" ? { entries: [] } : { entry: null },
        ),
        { headers: { "content-type": "application/json" } },
      ),
  };
  assert.deepEqual(await getJournal(transport, token), {
    ok: true,
    status: 200,
    data: { entries: [] },
  });
  assert.deepEqual(await getJournalEntry(transport, token, trade), {
    ok: true,
    status: 200,
    data: { entry: null },
  });
});
