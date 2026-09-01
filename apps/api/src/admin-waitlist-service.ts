import {
  type AdminWaitlistAccessState,
  type AdminWaitlistSortField,
  type SortDirection,
  waitlistStatusSchema,
} from "@dexera/contracts";
import {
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
