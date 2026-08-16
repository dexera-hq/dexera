import {
  accessAuditEvent,
  accessInvitation,
  and,
  count,
  type Database,
  desc,
  eq,
  inArray,
  like,
  lt,
  or,
  user,
  waitlistEntry,
  type WaitlistStatus,
} from "@dexera/db";
import { Hono, type Context } from "hono";
import { z } from "zod";

import { accessInvitationEmail } from "./email";
import type { AppEnv } from "./env";
import { getSession, readJson, safeLimit } from "./http";
import { issueInvitation } from "./invitation-service";

const inviteInput = z.object({ role: z.enum(["member", "tester"]).default("member") });

export const adminWaitlistRoutes = new Hono<AppEnv>()
  .get("/waitlist", async (context) => {
    return context.json(
      await loadWaitlistPage({
        db: context.get("db"),
        status: context.req.query("status"),
        search: context.req.query("search"),
        cursor: context.req.query("cursor"),
        limit: safeLimit(context.req.query("limit")),
      }),
    );
  })
  .post("/waitlist/:id/invite", async (context) => {
    const input = await readJson(context.req.raw, inviteInput);
    if (!input) return context.json({ error: "invalid_invitation" }, 400);
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const entry = await context.get("db").query.waitlistEntry.findFirst({
      where: eq(waitlistEntry.id, context.req.param("id")),
    });
    if (!entry) return context.json({ error: "waitlist_entry_not_found" }, 404);
    const invitation = await issueInvitation({
      db: context.get("db"),
      actorUserId: session.user.id,
      email: entry.email,
      role: input.role,
      locale: entry.locale,
      entryId: entry.id,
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
  .post("/waitlist/:id/reject", async (context) => {
    return transitionWaitlist(context, "rejected");
  })
  .post("/waitlist/:id/reopen", async (context) => {
    return transitionWaitlist(context, "waiting");
  });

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

export async function loadWaitlistPage({
  db,
  status,
  search,
  cursor,
  limit,
}: {
  db: Database;
  status?: string | undefined;
  search?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}) {
  const conditions = [];
  if (status && ["waiting", "invited", "accepted", "rejected"].includes(status)) {
    conditions.push(eq(waitlistEntry.status, status as WaitlistStatus));
  }
  const normalizedSearch = search?.trim().toLowerCase();
  if (normalizedSearch) conditions.push(like(waitlistEntry.email, `%${normalizedSearch}%`));
  const parsedCursor = parseWaitlistCursor(cursor);
  if (parsedCursor) {
    conditions.push(
      or(
        lt(waitlistEntry.createdAt, parsedCursor.createdAt),
        and(
          eq(waitlistEntry.createdAt, parsedCursor.createdAt),
          lt(waitlistEntry.id, parsedCursor.id),
        ),
      )!,
    );
  }

  const rows = await db
    .select()
    .from(waitlistEntry)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(waitlistEntry.createdAt), desc(waitlistEntry.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const emails = page.map((entry) => entry.email);
  const entryIds = page.map((entry) => entry.id);
  const invitations = entryIds.length
    ? await db
        .select()
        .from(accessInvitation)
        .where(inArray(accessInvitation.waitlistEntryId, entryIds))
        .orderBy(desc(accessInvitation.createdAt))
    : [];
  const users = emails.length
    ? await db
        .select({
          id: user.id,
          email: user.email,
          role: user.role,
          accessStatus: user.accessStatus,
          locale: user.locale,
        })
        .from(user)
        .where(inArray(user.email, emails))
    : [];
  const latestInvitation = new Map<string, (typeof invitations)[number]>();
  for (const invitation of invitations) {
    if (invitation.waitlistEntryId && !latestInvitation.has(invitation.waitlistEntryId)) {
      latestInvitation.set(invitation.waitlistEntryId, invitation);
    }
  }
  const usersByEmail = new Map(users.map((item) => [item.email, item]));
  const groupedCounts = await db
    .select({ status: waitlistEntry.status, count: count() })
    .from(waitlistEntry)
    .groupBy(waitlistEntry.status);
  const lastEntry = page.at(-1);

  return {
    items: page.map((entry) => ({
      ...entry,
      invitation: latestInvitation.get(entry.id) ?? null,
      user: usersByEmail.get(entry.email) ?? null,
    })),
    counts: Object.fromEntries(groupedCounts.map((item) => [item.status, item.count])),
    nextCursor:
      rows.length > limit && lastEntry ? `${lastEntry.createdAt.getTime()}:${lastEntry.id}` : null,
  };
}

function parseWaitlistCursor(value: string | undefined) {
  if (!value) return null;
  const separator = value.indexOf(":");
  if (separator < 1) return null;
  const timestamp = Number(value.slice(0, separator));
  const id = value.slice(separator + 1);
  if (!Number.isFinite(timestamp) || !id) return null;
  const createdAt = new Date(timestamp);
  if (Number.isNaN(createdAt.getTime())) return null;
  return { createdAt, id };
}
