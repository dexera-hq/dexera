import { accessInvitation, createDatabase, eq, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { issueInvitation } from "../src/invitation-service";
import { mockExternalServices } from "./helpers";

describe("localized invitations", () => {
  beforeEach(() => mockExternalServices());

  it("persists the selected invitation locale", async () => {
    const db = createDatabase(env.DB);
    const adminId = `locale-admin-${crypto.randomUUID()}`;
    await db.insert(user).values({
      id: adminId,
      name: "Locale Admin",
      email: `${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
    });
    const invitation = await issueInvitation({
      db,
      actorUserId: adminId,
      email: `invite-${crypto.randomUUID()}@example.com`,
      locale: "fr",
    });

    await expect(
      db.query.accessInvitation.findFirst({ where: eq(accessInvitation.id, invitation.id) }),
    ).resolves.toMatchObject({ locale: "fr", waitlistEntryId: expect.any(String) });
    await expect(
      db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.email, invitation.email) }),
    ).resolves.toMatchObject({ locale: "fr", status: "invited" });
  });
});
