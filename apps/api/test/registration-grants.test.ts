import { accessInvitation, createDatabase, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  createInvitationToken,
  findValidInvitation,
  hashToken,
  markInvitationAccepted,
  resolveRegistrationGrant,
} from "../src/access";

describe("registration grants", () => {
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
      role: "member",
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
    expect(grant).toMatchObject({ role: "member", verifiesEmail: true });

    await db.insert(user).values({
      id: "invited-user",
      name: "Invited User",
      email: "invited@example.com",
      emailVerified: true,
      role: "member",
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
});
