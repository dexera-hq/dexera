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

  it("uses Accept-Language and sends a localized acknowledgment", async () => {
    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: {
        "accept-language": "en;q=0.3, fr-FR;q=0.9",
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.90",
      },
      body: JSON.stringify({
        email: `french-${crypto.randomUUID()}@example.com`,
        turnstileToken: "valid-token",
      }),
    });

    expect(response.status).toBe(200);
    const resendCall = vi.mocked(fetch).mock.calls.find(([input]) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.startsWith("https://api.resend.com/");
    });
    expect(resendCall).toBeDefined();
    const payload = JSON.parse(String(resendCall?.[1]?.body)) as {
      subject: string;
      html: string;
    };
    expect(payload.subject).toBe("Vous êtes sur la liste d’attente Dexera");
    expect(payload.html).toContain('<html lang="fr">');
  });

  it("keeps background email failures off the response path and logs them safely", async () => {
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://challenges.cloudflare.com/turnstile/")) {
        return Response.json({ success: true });
      }
      if (url.startsWith("https://api.resend.com/")) {
        return Response.json(
          {
            name: "validation_error",
            message: "customer@example.com secret-token",
            statusCode: 422,
          },
          { status: 422 },
        );
      }
      throw new Error(`Unexpected external request: ${url}`);
    });

    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.91",
        "x-request-id": requestId,
      },
      body: JSON.stringify({
        email: `background-${crypto.randomUUID()}@example.com`,
        turnstileToken: "valid-token",
      }),
    });

    expect(response.status).toBe(200);
    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith({
        event: "background.failed",
        service: "api",
        requestId,
        method: "POST",
        route: "/waitlist",
        provider: "resend",
        errorClass: "ProviderResponseError",
      }),
    );
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("customer@example.com");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("secret-token");
    consoleError.mockRestore();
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
