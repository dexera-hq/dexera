import { accessAuditEvent, accessInvitation, eq, waitlistEntry } from "@dexera/db";
import { Hono } from "hono";
import { z } from "zod";

import { accessInvitationEmail } from "./email";
import type { AppEnv } from "./env";
import { getSession, readJson } from "./http";
import { issueInvitation } from "./invitation-service";

const directInviteInput = z.object({
  email: z.string().trim().email().max(320),
  role: z.enum(["member", "tester"]).default("member"),
  locale: z.enum(["en", "fr"]).default("en"),
});

export const adminInvitationRoutes = new Hono<AppEnv>()
  .post("/invitations", async (context) => {
    const input = await readJson(context.req.raw, directInviteInput);
    if (!input) return context.json({ error: "invalid_email" }, 400);
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const invitation = await issueInvitation({
      db: context.get("db"),
      actorUserId: session.user.id,
      email: input.email,
      role: input.role,
      locale: input.locale,
    });
    await accessInvitationEmail(
      context.env,
      invitation.email,
      invitation.token,
      invitation.id,
      invitation.locale,
    );
    return context.json({ success: true, invitation: { ...invitation, token: undefined } });
  })
  .post("/invitations/:id/resend", async (context) => {
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const previous = await context.get("db").query.accessInvitation.findFirst({
      where: eq(accessInvitation.id, context.req.param("id")),
    });
    if (!previous) return context.json({ error: "invitation_not_found" }, 404);
    const invitation = await issueInvitation({
      db: context.get("db"),
      actorUserId: session.user.id,
      email: previous.email,
      role: previous.role,
      locale: previous.locale,
      entryId: previous.waitlistEntryId,
    });
    await accessInvitationEmail(
      context.env,
      invitation.email,
      invitation.token,
      invitation.id,
      invitation.locale,
    );
    return context.json({ success: true });
  })
  .post("/invitations/:id/revoke", async (context) => {
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const db = context.get("db");
    const invitation = await db.query.accessInvitation.findFirst({
      where: eq(accessInvitation.id, context.req.param("id")),
    });
    if (!invitation) return context.json({ error: "invitation_not_found" }, 404);
    await db.batch([
      db
        .update(accessInvitation)
        .set({ revokedAt: new Date() })
        .where(eq(accessInvitation.id, invitation.id)),
      ...(invitation.waitlistEntryId
        ? [
            db
              .update(waitlistEntry)
              .set({ status: "waiting", invitedAt: null, actedByUserId: session.user.id })
              .where(eq(waitlistEntry.id, invitation.waitlistEntryId)),
          ]
        : []),
      db.insert(accessAuditEvent).values({
        id: crypto.randomUUID(),
        actorUserId: session.user.id,
        targetEmail: invitation.email,
        action: "invitation.revoked",
        role: invitation.role,
      }),
    ]);
    return context.json({ success: true });
  });
