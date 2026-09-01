import {
  type AdminWaitlistAccessState,
  type AdminWaitlistSortField,
  adminWaitlistExportInputSchema,
  adminWaitlistInputSchema,
  type SortDirection,
  waitlistStatusSchema,
} from "@dexera/contracts";
import {
  accessAuditEvent,
  accessInvitation,
  and,
  asc,
  count,
  type Database,
  desc,
  eq,
  inArray,
  sql,
  user,
  waitlistEntry,
} from "@dexera/db";
import { sValidator } from "@hono/standard-validator";
import { Hono, type Context } from "hono";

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

type WaitlistFilters = {
  status?: string | undefined;
  search?: string | undefined;
};

type WaitlistSort = {
  sortBy: AdminWaitlistSortField;
  sortDirection: SortDirection;
};

function waitlistConditions({ status, search }: WaitlistFilters) {
  const conditions = [];
  const parsedStatus = waitlistStatusSchema.safeParse(status);
  if (parsedStatus.success) conditions.push(eq(waitlistEntry.status, parsedStatus.data));
  const normalizedSearch = search?.trim().toLowerCase();
  if (normalizedSearch) {
    conditions.push(sql`instr(lower(${waitlistEntry.email}), ${normalizedSearch}) > 0`);
  }
  return conditions;
}

function waitlistOrder({ sortBy, sortDirection }: WaitlistSort) {
  const column = {
    email: waitlistEntry.email,
    createdAt: waitlistEntry.createdAt,
    status: waitlistEntry.status,
    source: waitlistEntry.source,
  }[sortBy];
  const direction = sortDirection === "asc" ? asc : desc;
  return [
    direction(column),
    direction(waitlistEntry.createdAt),
    direction(waitlistEntry.id),
  ] as const;
}

function accessState(
  invitation: typeof accessInvitation.$inferSelect | null,
  matchedUser: { accessStatus: "active" | "revoked" } | null,
  now: Date,
): AdminWaitlistAccessState {
  if (matchedUser) return matchedUser.accessStatus === "active" ? "active" : "paused";
  if (!invitation) return "not_invited";
  if (invitation.revokedAt) return "revoked";
  if (invitation.usedAt) return "active";
  if (invitation.expiresAt <= now) return "expired";
  return "pending";
}

export async function loadWaitlistPage({
  db,
  status,
  search,
  page = 1,
  pageSize = 25,
  sortBy = "createdAt",
  sortDirection = "desc",
}: {
  db: Database;
  page?: number;
  pageSize?: number;
  sortBy?: AdminWaitlistSortField;
  sortDirection?: SortDirection;
} & WaitlistFilters) {
  const conditions = waitlistConditions({ status, search });
  const where = conditions.length ? and(...conditions) : undefined;
  const [filteredCount] = await db.select({ count: count() }).from(waitlistEntry).where(where);
  const total = filteredCount?.count ?? 0;
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const effectivePage = pageCount === 0 ? 1 : Math.min(page, pageCount);
  const rows = await db
    .select()
    .from(waitlistEntry)
    .where(where)
    .orderBy(...waitlistOrder({ sortBy, sortDirection }))
    .limit(pageSize)
    .offset((effectivePage - 1) * pageSize);
  const emails = rows.map((entry) => entry.email);
  const entryIds = rows.map((entry) => entry.id);
  const invitations = entryIds.length
    ? await db
        .select()
        .from(accessInvitation)
        .where(inArray(accessInvitation.waitlistEntryId, entryIds))
        .orderBy(desc(accessInvitation.createdAt), desc(accessInvitation.id))
    : [];
  const users = emails.length
    ? await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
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
  const now = new Date();

  return {
    items: rows.map((entry) => {
      const invitation = latestInvitation.get(entry.id) ?? null;
      const matchedUser = usersByEmail.get(entry.email) ?? null;
      return {
        ...entry,
        invitation,
        user: matchedUser,
        accessState: accessState(invitation, matchedUser, now),
      };
    }),
    counts: Object.fromEntries(groupedCounts.map((item) => [item.status, item.count])),
    total,
    page: effectivePage,
    pageSize,
    pageCount,
  };
}

export async function exportWaitlistCsv({
  db,
  status,
  search,
  sortBy,
  sortDirection,
}: { db: Database } & WaitlistFilters & WaitlistSort) {
  const first = await loadWaitlistPage({
    db,
    status,
    search,
    page: 1,
    pageSize: 100,
    sortBy,
    sortDirection,
  });
  const rows = [...first.items];
  for (let page = 2; page <= first.pageCount; page += 1) {
    const next = await loadWaitlistPage({
      db,
      status,
      search,
      page,
      pageSize: 100,
      sortBy,
      sortDirection,
    });
    rows.push(...next.items);
  }

  const output = [
    ["name", "email", "joined_at", "status", "source", "access_state", "locale"],
    ...rows.map((row) => [
      row.user?.name ?? "",
      row.email,
      row.createdAt.toISOString(),
      row.status,
      row.source,
      row.accessState,
      row.locale,
    ]),
  ];
  return `\uFEFF${output.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function csvCell(value: string) {
  const neutralized = /^[=+\-@]/u.test(value) ? `'${value}` : value;
  return `"${neutralized.replaceAll('"', '""')}"`;
}
