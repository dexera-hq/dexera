import { accessInvitation, createDatabase, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createInvitationToken, findValidInvitation, hashToken } from "../src/access";
import { mockExternalServices, workerFetch } from "./helpers";

describe("email registration", () => {
  beforeEach(() => mockExternalServices());

  it("registers an invited user with a verified mailbox", async () => {
    const db = createDatabase(env.DB);
    const token = createInvitationToken();
    await db.insert(user).values({
      id: "signup-admin",
      name: "Signup Admin",
      email: "signup-admin@example.com",
      emailVerified: true,
      role: "admin",
    });
    await db.insert(waitlistEntry).values({
      id: "signup-entry",
      email: "signup@example.com",
      status: "invited",
    });
    await db.insert(accessInvitation).values({
      id: "signup-invitation",
      email: "signup@example.com",
      tokenHash: await hashToken(token),
      role: "member",
      waitlistEntryId: "signup-entry",
      invitedByUserId: "signup-admin",
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await workerFetch("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.20",
        origin: "http://localhost:5173",
        "x-dexera-invite-token": token,
        "x-turnstile-token": "valid-token",
      },
      body: JSON.stringify({
        name: "Signup User",
        email: " SIGNUP@EXAMPLE.COM ",
        password: "a-secure-test-password",
        callbackURL: "http://localhost:5173/fr/verify-email",
        locale: "fr",
      }),
    });

    expect(response.status).toBe(200);
    expect(
      vi.mocked(fetch).mock.calls.some(([input]) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return url.startsWith("https://api.resend.com/");
      }),
    ).toBe(false);
    await expect(
      env.DB.prepare(
        "SELECT email, emailVerified, role, accessStatus, locale FROM user WHERE email = ?",
      )
        .bind("signup@example.com")
        .first(),
    ).resolves.toEqual({
      email: "signup@example.com",
      emailVerified: 1,
      role: "member",
      accessStatus: "active",
      locale: "fr",
    });
    await expect(findValidInvitation(db, token)).resolves.toBeFalsy();
  });
});
