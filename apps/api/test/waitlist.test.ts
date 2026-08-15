import { createDatabase, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { loadWaitlistPage } from "../src/admin-waitlist-routes";
import { mockExternalServices, workerFetch } from "./helpers";

describe("waitlist", () => {
  beforeEach(() => mockExternalServices());

  it("normalizes and deduplicates submissions", async () => {
    const first = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.10" },
      body: JSON.stringify({ email: "  Person@Example.COM ", turnstileToken: "valid-token" }),
    });
    const duplicate = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.11" },
      body: JSON.stringify({ email: "person@example.com", turnstileToken: "valid-token" }),
    });

    expect(first.status).toBe(200);
    expect(duplicate.status).toBe(200);
    const firstBody = await first.json();
    expect(await duplicate.json()).toEqual(firstBody);
    expect(firstBody).toMatchObject({ success: true });
    const stored = await env.DB.prepare(
      "SELECT email, COUNT(*) AS total FROM waitlist_entry WHERE email = ? GROUP BY email",
    )
      .bind("person@example.com")
      .first();
    expect(stored).toEqual({ email: "person@example.com", total: 1 });
  });

  it("rejects failed Turnstile and malformed submissions", async () => {
    mockExternalServices({ turnstileSuccess: false });
    const blocked = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.12" },
      body: JSON.stringify({ email: "blocked@example.com", turnstileToken: "invalid-token" }),
    });
    const malformed = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", turnstileToken: "token" }),
    });

    expect(blocked.status).toBe(400);
    expect(malformed.status).toBe(400);
  });

  it("does not reveal invalid invitation details", async () => {
    const response = await workerFetch("/invitations/inspect?token=unknown");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ valid: false });
  });

  it("paginates every entry when a page boundary shares a timestamp", async () => {
    const db = createDatabase(env.DB);
    const createdAt = new Date("2026-08-15T12:00:00.000Z");
    for (const entry of Array.from({ length: 30 }, (_, index) => ({
      id: `same-time-${index.toString().padStart(2, "0")}`,
      email: `same-time-${index.toString().padStart(2, "0")}@example.com`,
      createdAt,
    }))) {
      await db.insert(waitlistEntry).values(entry);
    }

    const firstPage = await loadWaitlistPage({ db, limit: 25, search: "same-time-" });
    const secondPage = await loadWaitlistPage({
      db,
      limit: 25,
      cursor: firstPage.nextCursor!,
      search: "same-time-",
    });
    const ids = [...firstPage.items, ...secondPage.items].map((entry) => entry.id);

    expect(firstPage.items).toHaveLength(25);
    expect(secondPage.items).toHaveLength(5);
    expect(new Set(ids).size).toBe(30);
  });
});
