import { adminWaitlistExportInputSchema, adminWaitlistInputSchema } from "@dexera/contracts";
import { accessAuditEvent, eq, waitlistEntry } from "@dexera/db";
import { sValidator } from "@hono/standard-validator";
import { Hono, type Context } from "hono";

import { exportWaitlistCsv } from "./admin-waitlist-export";
import { loadWaitlistPage } from "./admin-waitlist-service";
import { accessInvitationEmail, EmailQueuePublicationError } from "./email";
import type { AppEnv } from "./env";
import { getSession, jsonValidationError } from "./http";
import { issueInvitation } from "./invitation-service";

export const adminWaitlistRoutes = new Hono<AppEnv>()
  .post(
    "/waitlist",
    sValidator("json", adminWaitlistInputSchema, (result, context) => {
      if (!result.success) return context.json({ error: "invalid_query" } as const, 400);
    }),
    async (context) => {
      const query = context.req.valid("json");
      return context.json(
        await loadWaitlistPage({
          db: context.get("db"),
          status: query.status,
          search: query.search,
          page: query.page,
          pageSize: query.pageSize,
          sortBy: query.sortBy,
          sortDirection: query.sortDirection,
        }),
      );
    },
  )
  .post(
    "/waitlist/export",
    sValidator("json", adminWaitlistExportInputSchema, (result, context) => {
      if (!result.success) return context.json({ error: "invalid_query" } as const, 400);
    }),
    async (context) => {
      const query = context.req.valid("json");
      const csv = await exportWaitlistCsv({ db: context.get("db"), ...query });
      return context.body(csv, 200, {
        "Content-Disposition": 'attachment; filename="dexera-waitlist.csv"',
        "Content-Type": "text/csv; charset=utf-8",
      });
    },
  )
  .post("/waitlist/:id/invite", async (context) => {
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const entry = await context.get("db").query.waitlistEntry.findFirst({
      where: eq(waitlistEntry.id, context.req.param("id")),
    });
    if (!entry) return context.json({ error: "waitlist_entry_not_found" }, 404);
    const invitation = await issueInvitation({
      db: context.get("db"),
      actorUserId: session.user.id,
      email: entry.email,
      locale: entry.locale,
      entryId: entry.id,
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
  })
  .post("/waitlist/:id/reject", async (context) => {
    return transitionWaitlist(context, "rejected");
  })
  .post("/waitlist/:id/reopen", async (context) => {
    return transitionWaitlist(context, "waiting");
  });

adminWaitlistRoutes.onError(jsonValidationError("invalid_query"));

async function transitionWaitlist(
  context: Context<AppEnv, "/waitlist/:id/:action">,
  status: "rejected" | "waiting",
) {
  const session = (await getSession(context.get("auth"), context.req.raw))!;
  const id = context.req.param("id");
  const db = context.get("db");
  const entry = await db.query.waitlistEntry.findFirst({ where: eq(waitlistEntry.id, id) });
  if (!entry) return context.json({ error: "waitlist_entry_not_found" }, 404);
  await db.batch([
    db
      .update(waitlistEntry)
      .set({
        status,
        rejectedAt: status === "rejected" ? new Date() : null,
        actedByUserId: session.user.id,
      })
      .where(eq(waitlistEntry.id, id)),
    db.insert(accessAuditEvent).values({
      id: crypto.randomUUID(),
      actorUserId: session.user.id,
      targetEmail: entry.email,
      action: status === "rejected" ? "waitlist.rejected" : "waitlist.reopened",
    }),
  ]);
  return context.json({ success: true });
}
