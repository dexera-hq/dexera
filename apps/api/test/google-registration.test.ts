import { accessInvitation, account, createDatabase, eq, user } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { createInvitationToken, findValidInvitation, hashToken } from "../src/access";
import {
  finishGoogleFlow,
  googleUser,
  openRegistrationFetch,
  startGoogleFlow,
} from "./google-auth-helpers";
import { mockExternalServices } from "./helpers";

describe("Google registration", () => {
  beforeEach(() => mockExternalServices());

  it("registers an invited user and consumes the invitation", async () => {
    const db = createDatabase(env.DB);
    const token = createInvitationToken();
    await db.insert(user).values({
      id: "google-signup-admin",
      name: "Google Signup Admin",
      email: "google-signup-admin@example.com",
      emailVerified: true,
      role: "admin",
    });
    await db.insert(accessInvitation).values({
      id: "google-signup-invitation",
      email: "google-signup@example.com",
      tokenHash: await hashToken(token),
      role: "member",
      invitedByUserId: "google-signup-admin",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockExternalServices({ googleProfile: googleUser("google-signup@example.com") });

    const response = await finishGoogleFlow(
      await startGoogleFlow({ invitationToken: token, locale: "fr", requestSignUp: true }),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("http://localhost:5173/");
    await expect(
      db.query.user.findFirst({ where: eq(user.email, "google-signup@example.com") }),
    ).resolves.toMatchObject({
      emailVerified: true,
      role: "member",
      accessStatus: "active",
      locale: "fr",
    });
    const googleAccount = await db.query.account.findFirst({
      where: eq(account.providerId, "google"),
    });
    expect(googleAccount).toMatchObject({
      issuer: "https://accounts.google.com",
      accountId: "google-google-signup@example.com",
    });
    expect(googleAccount?.accessToken).not.toBe("google-access-token");
    await expect(findValidInvitation(db, token)).resolves.toBeFalsy();
  });

  it("creates a member when registration is open", async () => {
    const db = createDatabase(env.DB);
    mockExternalServices({ googleProfile: googleUser("open-google@example.com") });

    const response = await finishGoogleFlow(
      await startGoogleFlow({ fetcher: openRegistrationFetch, requestSignUp: true }),
      openRegistrationFetch,
    );

    expect(response.status).toBe(302);
    await expect(
      db.query.user.findFirst({ where: eq(user.email, "open-google@example.com") }),
    ).resolves.toMatchObject({ emailVerified: true, role: "member", accessStatus: "active" });
  });

  it("rejects an invitation that belongs to another email", async () => {
    const db = createDatabase(env.DB);
    const token = createInvitationToken();
    await db.insert(user).values({
      id: "mismatch-admin",
      name: "Mismatch Admin",
      email: "mismatch-admin@example.com",
      emailVerified: true,
      role: "admin",
    });
    await db.insert(accessInvitation).values({
      id: "mismatch-invitation",
      email: "invitation-owner@example.com",
      tokenHash: await hashToken(token),
      role: "member",
      invitedByUserId: "mismatch-admin",
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockExternalServices({ googleProfile: googleUser("uninvited-google@example.com") });

    const response = await finishGoogleFlow(
      await startGoogleFlow({ invitationToken: token, requestSignUp: true }),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=REGISTRATION_REQUIRES_INVITATION");
    await expect(
      db.query.user.findFirst({ where: eq(user.email, "uninvited-google@example.com") }),
    ).resolves.toBeUndefined();
    await expect(findValidInvitation(db, token)).resolves.toBeTruthy();
  });
});
