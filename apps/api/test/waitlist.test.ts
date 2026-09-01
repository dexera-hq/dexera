import { accessInvitation, createDatabase, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { exportWaitlistCsv, loadWaitlistPage } from "../src/admin-waitlist-routes";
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
      "SELECT email, locale, source, COUNT(*) AS total FROM waitlist_entry WHERE email = ? GROUP BY email, locale, source",
    )
      .bind("person@example.com")
      .first();
    expect(stored).toEqual({
      email: "person@example.com",
      locale: "fr",
      source: "public_waitlist",
      total: 1,
    });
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

    const firstPage = await loadWaitlistPage({ db, pageSize: 25, page: 1, search: "same-time-" });
    const secondPage = await loadWaitlistPage({
      db,
      pageSize: 25,
      page: 2,
      search: "same-time-",
    });
    const clampedPage = await loadWaitlistPage({
      db,
      pageSize: 25,
      page: 999,
      search: "same-time-",
    });
    const ids = [...firstPage.items, ...secondPage.items].map((entry) => entry.id);

    expect(firstPage.items).toHaveLength(25);
    expect(secondPage.items).toHaveLength(5);
    expect(firstPage).toMatchObject({ total: 30, page: 1, pageCount: 2 });
    expect(secondPage).toMatchObject({ total: 30, page: 2, pageCount: 2 });
    expect(clampedPage).toMatchObject({ total: 30, page: 2, pageCount: 2 });
    expect(clampedPage.items.map((entry) => entry.id)).toEqual(
      secondPage.items.map((entry) => entry.id),
    );
    expect(new Set(ids).size).toBe(30);
  });

  it("sorts enriched admin rows and exports spreadsheet-safe CSV", async () => {
    const db = createDatabase(env.DB);
    const id = crypto.randomUUID();
    const email = `csv-${id}@example.com`;
    await db.insert(waitlistEntry).values({
      id,
      email,
      status: "accepted",
      source: "direct_invitation",
    });
    await db.insert(user).values({
      id: `user-${id}`,
      name: '=HYPERLINK("https://example.com")',
      email,
      emailVerified: true,
      image: "https://lh3.googleusercontent.com/avatar",
    });

    const page = await loadWaitlistPage({
      db,
      search: email,
      sortBy: "email",
      sortDirection: "asc",
    });
    expect(page.items[0]).toMatchObject({
      source: "direct_invitation",
      accessState: "active",
      user: {
        name: '=HYPERLINK("https://example.com")',
        image: "https://lh3.googleusercontent.com/avatar",
      },
    });

    const csv = await exportWaitlistCsv({
      db,
      search: email,
      sortBy: "email",
      sortDirection: "asc",
    });
    expect(csv).toContain('"\'=HYPERLINK(""https://example.com"")"');
    expect(csv).toContain('"direct_invitation","active"');
  });

  it("derives every invitation and member access state", async () => {
    const db = createDatabase(env.DB);
    const suffix = crypto.randomUUID();
    const inviterId = `states-inviter-${suffix}`;
    await db.insert(user).values({
      id: inviterId,
      name: "States Inviter",
      email: `states-inviter-${suffix}@example.com`,
      emailVerified: true,
      role: "admin",
    });

    const stateIds = ["not-invited", "pending", "expired", "revoked", "used", "paused"];
    await db.insert(waitlistEntry).values(
      stateIds.map(
        (state) =>
          ({
            id: `states-${state}-${suffix}`,
            email: `states-${state}-${suffix}@example.com`,
            source: state === "pending" ? "direct_invitation" : "public_waitlist",
          }) satisfies typeof waitlistEntry.$inferInsert,
      ),
    );
    await db.insert(user).values({
      id: `states-paused-user-${suffix}`,
      name: "Paused Member",
      email: `states-paused-${suffix}@example.com`,
      emailVerified: true,
      accessStatus: "revoked",
    });

    const now = Date.now();
    await db.insert(accessInvitation).values(
      ["pending", "expired", "revoked", "used"].map((state, index) => ({
        id: `states-invitation-${state}-${suffix}`,
        email: `states-${state}-${suffix}@example.com`,
        tokenHash: `states-token-${state}-${suffix}`,
        waitlistEntryId: `states-${state}-${suffix}`,
        invitedByUserId: inviterId,
        expiresAt: new Date(state === "expired" ? now - 1_000 : now + 60_000),
        revokedAt: state === "revoked" ? new Date(now) : null,
        usedAt: state === "used" ? new Date(now) : null,
        createdAt: new Date(now + index),
      })),
    );

    const page = await loadWaitlistPage({
      db,
      search: `states-`,
      sortBy: "source",
      sortDirection: "asc",
      pageSize: 20,
    });
    const states = Object.fromEntries(page.items.map((item) => [item.email, item.accessState]));
    expect(states).toMatchObject({
      [`states-not-invited-${suffix}@example.com`]: "not_invited",
      [`states-pending-${suffix}@example.com`]: "pending",
      [`states-expired-${suffix}@example.com`]: "expired",
      [`states-revoked-${suffix}@example.com`]: "revoked",
      [`states-used-${suffix}@example.com`]: "active",
      [`states-paused-${suffix}@example.com`]: "paused",
    });

    await expect(
      loadWaitlistPage({
        db,
        search: `missing-${suffix}`,
        sortBy: "status",
        sortDirection: "desc",
      }),
    ).resolves.toMatchObject({ items: [], total: 0, page: 1, pageCount: 0 });
  });

  it("exports every matching record across internal page boundaries", async () => {
    const db = createDatabase(env.DB);
    const suffix = crypto.randomUUID();
    const entries = Array.from({ length: 101 }, (_, index) => ({
      id: `bulk-export-${index}-${suffix}`,
      email: `bulk-export-${index}-${suffix}@example.com`,
    }));
    for (let start = 0; start < entries.length; start += 20) {
      await db.insert(waitlistEntry).values(entries.slice(start, start + 20));
    }

    const csv = await exportWaitlistCsv({
      db,
      search: `bulk-export-`,
      sortBy: "createdAt",
      sortDirection: "desc",
    });
    expect(csv.match(/bulk-export-/gu)).toHaveLength(101);
  });
});
