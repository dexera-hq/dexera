import { directInvitationInputSchema } from "@dexera/contracts";
import { accessAuditEvent, accessInvitation, eq, waitlistEntry } from "@dexera/db";
import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";

import { accessInvitationEmail, EmailQueuePublicationError } from "./email";
import type { AppEnv } from "./env";
import { getSession, jsonValidationError } from "./http";
import { issueInvitation } from "./invitation-service";

export const adminInvitationRoutes = new Hono<AppEnv>()
  .post(
    "/invitations",
    sValidator("json", directInvitationInputSchema, (result, context) => {
      if (!result.success) return context.json({ error: "invalid_email" } as const, 400);
    }),
    async (context) => {
      const input = context.req.valid("json");
      const session = (await getSession(context.get("auth"), context.req.raw))!;
      const invitation = await issueInvitation({
        db: context.get("db"),
        actorUserId: session.user.id,
        email: input.email,
        locale: input.locale,
      });
      try {
        await accessInvitationEmail(
          context.env,
          invitation.email,
          invitation.token,
          invitation.id,
          invitation.locale,
          context.get("requestId"),
        );
      } catch (error) {
        if (!(error instanceof EmailQueuePublicationError)) throw error;
        return context.json(
          {
            error: "email_not_queued",
            committed: true,
            resource: { kind: "invitation", id: invitation.id },
          } as const,
          409,
        );
      }
      return context.json({ success: true, invitation: { ...invitation, token: undefined } });
    },
  )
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
      locale: previous.locale,
      entryId: previous.waitlistEntryId,
    });
    try {
      await accessInvitationEmail(
        context.env,
        invitation.email,
        invitation.token,
        invitation.id,
        invitation.locale,
        context.get("requestId"),
      );
    } catch (error) {
      if (!(error instanceof EmailQueuePublicationError)) throw error;
      return context.json(
        {
          error: "email_not_queued",
          committed: true,
          resource: { kind: "invitation", id: invitation.id },
        } as const,
        409,
      );
    }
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

adminInvitationRoutes.onError(jsonValidationError("invalid_email"));
