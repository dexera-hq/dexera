import { accessInvitation, createDatabase, eq, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { issueInvitation } from "../src/invitation-service";

const adminId = `invitation-service-admin-${crypto.randomUUID()}`;

beforeAll(async () => {
  await createDatabase(env.DB)
    .insert(user)
    .values({
      id: adminId,
      name: "Invitation Service Admin",
      email: `${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
    });
});

describe("invitation service", () => {
  it("does not downgrade an accepted member when issuing a direct invitation", async () => {
    const db = createDatabase(env.DB);
    const entryId = `accepted-entry-${crypto.randomUUID()}`;
    const email = `${entryId}@example.com`;
    const acceptedAt = new Date("2026-08-20T12:00:00.000Z");
    await db.insert(waitlistEntry).values({
      id: entryId,
      email,
      status: "accepted",
      acceptedAt,
    });

    const invitation = await issueInvitation({
      db,
      actorUserId: adminId,
      email,
      locale: "en",
    });

    await expect(
      db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.id, entryId) }),
    ).resolves.toMatchObject({ status: "accepted", acceptedAt });
    await expect(
      db.query.accessInvitation.findFirst({ where: eq(accessInvitation.id, invitation.id) }),
    ).resolves.toMatchObject({ waitlistEntryId: entryId });
  });

  it("reconciles existing rows when backfilling direct invitations", async () => {
    const db = createDatabase(env.DB);
    const activeEntryId = `active-entry-${crypto.randomUUID()}`;
    const activeEmail = `${activeEntryId}@example.com`;
    const activeInvitationId = `active-invitation-${crypto.randomUUID()}`;
    const activeCreatedAt = new Date("2026-08-21T10:00:00.000Z");
    const redeemedEntryId = `redeemed-entry-${crypto.randomUUID()}`;
    const redeemedEmail = `${redeemedEntryId}@example.com`;
    const redeemedInvitationId = `redeemed-invitation-${crypto.randomUUID()}`;
    const redeemedCreatedAt = new Date("2026-08-19T10:00:00.000Z");
    const redeemedAt = new Date("2026-08-20T10:00:00.000Z");
    const acceptedEntryId = `preserved-entry-${crypto.randomUUID()}`;
    const acceptedEmail = `${acceptedEntryId}@example.com`;
    const acceptedInvitationId = `preserved-invitation-${crypto.randomUUID()}`;
    const originalAcceptedAt = new Date("2026-08-18T12:00:00.000Z");

    await db.insert(waitlistEntry).values([
      { id: activeEntryId, email: activeEmail },
      {
        id: redeemedEntryId,
        email: redeemedEmail,
        status: "rejected",
        rejectedAt: new Date("2026-08-18T10:00:00.000Z"),
      },
      {
        id: acceptedEntryId,
        email: acceptedEmail,
        status: "accepted",
        acceptedAt: originalAcceptedAt,
      },
    ]);
    await db.insert(accessInvitation).values([
      {
        id: activeInvitationId,
        email: activeEmail,
        tokenHash: `token-${activeInvitationId}`,
        locale: "en",
        invitedByUserId: adminId,
        expiresAt: new Date("2026-08-28T10:00:00.000Z"),
        createdAt: activeCreatedAt,
      },
      {
        id: redeemedInvitationId,
        email: redeemedEmail,
        tokenHash: `token-${redeemedInvitationId}`,
        locale: "fr",
        invitedByUserId: adminId,
        expiresAt: new Date("2026-08-26T10:00:00.000Z"),
        createdAt: redeemedCreatedAt,
        usedAt: redeemedAt,
      },
      {
        id: acceptedInvitationId,
        email: acceptedEmail,
        tokenHash: `token-${acceptedInvitationId}`,
        locale: "en",
        invitedByUserId: adminId,
        expiresAt: new Date("2026-08-29T10:00:00.000Z"),
        createdAt: new Date("2026-08-22T10:00:00.000Z"),
      },
    ]);

    const migration = env.TEST_MIGRATIONS.find(({ name }) =>
      name.includes("20260822230232_backfill_direct_invitations"),
    );
    expect(migration).toBeDefined();
    await env.DB.batch(migration!.queries.map((query) => env.DB.prepare(query)));

    await expect(
      db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.id, activeEntryId) }),
    ).resolves.toMatchObject({
      status: "invited",
      invitedAt: activeCreatedAt,
      acceptedAt: null,
      rejectedAt: null,
    });
    await expect(
      db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.id, redeemedEntryId) }),
    ).resolves.toMatchObject({
      status: "accepted",
      invitedAt: redeemedCreatedAt,
      acceptedAt: redeemedAt,
      rejectedAt: null,
    });
    await expect(
      db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.id, acceptedEntryId) }),
    ).resolves.toMatchObject({ status: "accepted", acceptedAt: originalAcceptedAt });
    await expect(
      db.query.accessInvitation.findFirst({
        where: eq(accessInvitation.id, activeInvitationId),
      }),
    ).resolves.toMatchObject({ waitlistEntryId: activeEntryId });
    await expect(
      db.query.accessInvitation.findFirst({
        where: eq(accessInvitation.id, redeemedInvitationId),
      }),
    ).resolves.toMatchObject({ waitlistEntryId: redeemedEntryId });
    await expect(
      db.query.accessInvitation.findFirst({
        where: eq(accessInvitation.id, acceptedInvitationId),
      }),
    ).resolves.toMatchObject({ waitlistEntryId: acceptedEntryId });
  });
});
