import { accessInvitation, createDatabase, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createInvitationToken,
  findValidInvitation,
  hashToken,
  markInvitationAccepted,
  resolveRegistrationGrant,
} from "../src/access";
import { mockExternalServices, workerFetch } from "./helpers";

describe("registration access", () => {
  beforeEach(() => mockExternalServices());

  it("enforces invitation ownership, role assignment, and single use", async () => {
    const db = createDatabase(env.DB);
    const token = createInvitationToken();
    await db.insert(user).values({
      id: "test-admin",
      name: "Test Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    });
    await db.insert(waitlistEntry).values({
      id: "test-invited-entry",
      email: "invited@example.com",
      status: "invited",
    });
    await db.insert(accessInvitation).values({
      id: "test-invitation",
      email: "invited@example.com",
      tokenHash: await hashToken(token),
      role: "tester",
      waitlistEntryId: "test-invited-entry",
      invitedByUserId: "test-admin",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      resolveRegistrationGrant({
        db,
        email: "different@example.com",
        invitationToken: token,
        waitlistEnabled: true,
        bootstrapAdmins: new Set(),
      }),
    ).resolves.toBeNull();
    const grant = await resolveRegistrationGrant({
      db,
      email: " Invited@Example.com ",
      invitationToken: token,
      waitlistEnabled: true,
      bootstrapAdmins: new Set(),
    });
    expect(grant).toMatchObject({ role: "tester", verifiesEmail: true });

    await db.insert(user).values({
      id: "invited-user",
      name: "Invited User",
      email: "invited@example.com",
      emailVerified: true,
      role: "tester",
    });
    await markInvitationAccepted(db, grant!, "invited-user", "invited@example.com");
    await expect(findValidInvitation(db, token)).resolves.toBeFalsy();
    await expect(
      env.DB.prepare("SELECT status FROM waitlist_entry WHERE id = ?")
        .bind("test-invited-entry")
        .first(),
    ).resolves.toEqual({ status: "accepted" });
  });

  it("resolves open and bootstrap grants", async () => {
    const db = createDatabase(env.DB);
    await expect(
      resolveRegistrationGrant({
        db,
        email: "member@example.com",
        invitationToken: null,
        waitlistEnabled: false,
        bootstrapAdmins: new Set(),
      }),
    ).resolves.toEqual({ role: "member", verifiesEmail: false });
    await expect(
      resolveRegistrationGrant({
        db,
        email: " ADMIN@EXAMPLE.COM ",
        invitationToken: null,
        waitlistEnabled: true,
        bootstrapAdmins: new Set(["admin@example.com"]),
      }),
    ).resolves.toEqual({ role: "admin", verifiesEmail: false });
  });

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
      role: "tester",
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
        "x-dexera-invite": token,
        "x-turnstile-token": "valid-token",
      },
      body: JSON.stringify({
        name: "Signup User",
        email: " SIGNUP@EXAMPLE.COM ",
        password: "a-secure-test-password",
        callbackURL: "http://localhost:5173/verify-email",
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
      env.DB.prepare("SELECT email, emailVerified, role, accessStatus FROM user WHERE email = ?")
        .bind("signup@example.com")
        .first(),
    ).resolves.toEqual({
      email: "signup@example.com",
      emailVerified: 1,
      role: "tester",
      accessStatus: "active",
    });
    await expect(findValidInvitation(db, token)).resolves.toBeFalsy();
  });
});
