import { createDatabase, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadWaitlistPage } from "../src/admin-waitlist-routes";
import { mockExternalServices, workerFetch } from "./helpers";

describe("waitlist", () => {
  beforeEach(() => mockExternalServices());

  it("normalizes and deduplicates submissions", async () => {
    const first = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.10" },
      body: JSON.stringify({
        email: "  Person@Example.COM ",
        turnstileToken: "valid-token",
        locale: "en",
      }),
    });
    const duplicate = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.11" },
      body: JSON.stringify({
        email: "person@example.com",
        turnstileToken: "valid-token",
        locale: "fr",
      }),
    });

    expect(first.status).toBe(200);
    expect(duplicate.status).toBe(200);
    const firstBody = await first.json();
    expect(await duplicate.json()).toEqual(firstBody);
    expect(firstBody).toMatchObject({ success: true });
    const stored = await env.DB.prepare(
      "SELECT email, locale, COUNT(*) AS total FROM waitlist_entry WHERE email = ? GROUP BY email, locale",
    )
      .bind("person@example.com")
      .first();
    expect(stored).toEqual({ email: "person@example.com", locale: "fr", total: 1 });
  });

  it("reports a committed state without inviting an automatic retry when publication fails", async () => {
    const email = `queue-failure-${crypto.randomUUID()}@example.com`;
    const queueSend = vi.spyOn(env.EMAIL_QUEUE, "send").mockRejectedValueOnce(new Error("offline"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.89" },
      body: JSON.stringify({ email, turnstileToken: "valid-token", locale: "en" }),
    });

    expect(response.status).toBe(409);
    const payload = await response.json();
    expect(payload).toEqual({
      error: "email_not_queued",
      committed: true,
      resource: { kind: "waitlist_entry", id: expect.any(String) },
    });
    await expect(
      env.DB.prepare("SELECT email FROM waitlist_entry WHERE email = ?").bind(email).first(),
    ).resolves.toEqual({ email });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(email);
    queueSend.mockRestore();
    consoleError.mockRestore();
  });

  it("uses Accept-Language for the queued acknowledgment", async () => {
    const email = `french-${crypto.randomUUID()}@example.com`;
    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: {
        "accept-language": "en;q=0.3, fr-FR;q=0.9",
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.90",
      },
      body: JSON.stringify({
        email,
        turnstileToken: "valid-token",
      }),
    });

    expect(response.status).toBe(200);
    await expect(
      env.DB.prepare("SELECT locale FROM waitlist_entry WHERE email = ?").bind(email).first(),
    ).resolves.toEqual({ locale: "fr" });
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
    await expect(blocked.json()).resolves.toEqual({ error: "turnstile_failed" });
    expect(malformed.status).toBe(400);
    await expect(malformed.json()).resolves.toEqual({ error: "invalid_email" });
  });

  it.each([
    ["invalid JSON", "not-json"],
    ["missing fields", "{}"],
    [
      "invalid locale",
      JSON.stringify({
        email: "locale@example.com",
        turnstileToken: "token",
        locale: "es",
      }),
    ],
    [
      "oversized Turnstile token",
      JSON.stringify({
        email: "token@example.com",
        turnstileToken: "x".repeat(2049),
      }),
    ],
  ])("returns the stable validation error for %s", async (_case, body) => {
    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_email" });
  });

  it("does not reveal invalid invitation details", async () => {
    const response = await workerFetch("/invitations/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "unknown" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ valid: false });
  });

  it.each(["", "x".repeat(257)])("treats invalid invitation tokens as invalid", async (token) => {
    const response = await workerFetch("/invitations/inspect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });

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
