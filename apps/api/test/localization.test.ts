import { accessInvitation, createDatabase, eq, user, waitlistEntry } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { accessInvitationEmail } from "../src/email";
import { issueInvitation } from "../src/invitation-service";
import { mockExternalServices } from "./helpers";

describe("localized invitations", () => {
  beforeEach(() => mockExternalServices());

  it("persists the selected locale and renders a localized invitation", async () => {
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
    await accessInvitationEmail(
      env,
      invitation.email,
      invitation.token,
      invitation.id,
      invitation.locale,
    );

    const resendCall = vi.mocked(fetch).mock.calls.find(([input]) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.startsWith("https://api.resend.com/");
    });
    const payload = JSON.parse(String(resendCall?.[1]?.body)) as {
      subject: string;
      html: string;
    };
    expect(payload.subject).toBe("Votre accès Dexera est prêt");
    expect(payload.html).toContain('<html lang="fr">');
    expect(payload.html).toContain("/fr/register?invite=");
  });
});
