import type { Locale } from "@dexera/localization";
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { type AccessRole, user } from "./auth-schema";

export const waitlistStatuses = ["waiting", "invited", "accepted", "rejected"] as const;
export type WaitlistStatus = (typeof waitlistStatuses)[number];

export const waitlistEntry = sqliteTable(
  "waitlist_entry",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    status: text().$type<WaitlistStatus>().notNull().default("waiting"),
    locale: text().$type<Locale>().notNull().default("en"),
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
    check("waitlist_entry_locale_check", sql`${table.locale} in ('en', 'fr')`),
  ],
);

export const accessInvitation = sqliteTable(
  "access_invitation",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    tokenHash: text().notNull(),
    role: text().$type<Exclude<AccessRole, "admin">>().notNull().default("member"),
    locale: text().$type<Locale>().notNull().default("en"),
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
    check("access_invitation_locale_check", sql`${table.locale} in ('en', 'fr')`),
  ],
);

export const accessAuditEvent = sqliteTable(
  "access_audit_event",
  {
    id: text().primaryKey(),
    actorUserId: text().references(() => user.id, { onDelete: "set null" }),
    targetUserId: text().references(() => user.id, { onDelete: "set null" }),
    targetEmail: text().notNull(),
    action: text().notNull(),
    role: text().$type<AccessRole>(),
    metadata: text(),
    createdAt: integer({ mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [index("access_audit_target_idx").on(table.targetEmail, table.createdAt)],
);
