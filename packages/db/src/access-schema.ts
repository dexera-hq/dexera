import {
  invitationRoles,
  supportedLocales,
  waitlistEntrySources,
  waitlistStatuses,
} from "@dexera/contracts";
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { accessRoles, user } from "./auth-schema";

export {
  invitationRoles,
  waitlistEntrySources,
  waitlistStatuses,
  type InvitationRole,
  type WaitlistEntrySource,
  type WaitlistStatus,
} from "@dexera/contracts";

export const accessAuditActions = [
  "access.active",
  "access.revoked",
  "invitation.created",
  "invitation.redeemed",
  "invitation.revoked",
  "user.registered",
  "waitlist.invited",
  "waitlist.rejected",
  "waitlist.reopened",
] as const;
export type AccessAuditAction = (typeof accessAuditActions)[number];

function enumValues(values: readonly string[]) {
  return sql.raw(`(${values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ")})`);
}

export const waitlistEntry = sqliteTable(
  "waitlist_entry",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    status: text({ enum: waitlistStatuses }).notNull().default("waiting"),
    source: text({ enum: waitlistEntrySources }).notNull().default("public_waitlist"),
    locale: text({ enum: supportedLocales }).notNull().default("en"),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`)
      .$onUpdate(() => new Date()),
    invitedAt: integer({ mode: "timestamp_ms" }),
    acceptedAt: integer({ mode: "timestamp_ms" }),
    rejectedAt: integer({ mode: "timestamp_ms" }),
    actedByUserId: text().references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("waitlist_entry_email_unique").on(table.email),
    index("waitlist_entry_status_created_idx").on(table.status, table.createdAt),
    check("waitlist_entry_status_check", sql`${table.status} in ${enumValues(waitlistStatuses)}`),
    check(
      "waitlist_entry_source_check",
      sql`${table.source} in ${enumValues(waitlistEntrySources)}`,
    ),
    check("waitlist_entry_locale_check", sql`${table.locale} in ${enumValues(supportedLocales)}`),
  ],
);

export const accessInvitation = sqliteTable(
  "access_invitation",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    tokenHash: text().notNull(),
    role: text({ enum: invitationRoles }).notNull().default("member"),
    locale: text({ enum: supportedLocales }).notNull().default("en"),
    waitlistEntryId: text().references(() => waitlistEntry.id, { onDelete: "set null" }),
    invitedByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    expiresAt: integer({ mode: "timestamp_ms" }).notNull(),
    usedAt: integer({ mode: "timestamp_ms" }),
    revokedAt: integer({ mode: "timestamp_ms" }),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("access_invitation_token_hash_unique").on(table.tokenHash),
    index("access_invitation_email_idx").on(table.email),
    check("access_invitation_role_check", sql`${table.role} in ${enumValues(invitationRoles)}`),
    check(
      "access_invitation_locale_check",
      sql`${table.locale} in ${enumValues(supportedLocales)}`,
    ),
  ],
);

export const accessAuditEvent = sqliteTable(
  "access_audit_event",
  {
    id: text().primaryKey(),
    actorUserId: text().references(() => user.id, { onDelete: "set null" }),
    targetUserId: text().references(() => user.id, { onDelete: "set null" }),
    targetEmail: text().notNull(),
    action: text({ enum: accessAuditActions }).notNull(),
    role: text({ enum: accessRoles }),
    metadata: text(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("access_audit_target_idx").on(table.targetEmail, table.createdAt),
    check(
      "access_audit_event_action_check",
      sql`${table.action} in ${enumValues(accessAuditActions)}`,
    ),
    check("access_audit_event_role_check", sql`${table.role} in ${enumValues(accessRoles)}`),
  ],
);
