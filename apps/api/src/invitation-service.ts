import type { Locale } from "@dexera/contracts";
import {
  accessAuditEvent,
  accessInvitation,
  and,
  type Database,
  eq,
  inArray,
  isNull,
  waitlistEntry,
} from "@dexera/db";

import { createInvitationToken, hashToken, INVITATION_TTL_MS, normalizeEmail } from "./access";

export async function issueInvitation({
  db,
  actorUserId,
  email,
  locale,
  entryId,
}: {
  db: Database;
  actorUserId: string;
  email: string;
  locale: Locale;
  entryId?: string | null;
}) {
  const normalizedEmail = normalizeEmail(email);
  const token = createInvitationToken();
  const tokenHash = await hashToken(token);
  const invitationId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  const waitlistEntryId =
    entryId ?? (await ensureWaitlistEntry(db, normalizedEmail, locale, actorUserId));
  const revokeExisting = db
    .update(accessInvitation)
    .set({ revokedAt: now })
    .where(
      and(
        eq(accessInvitation.email, normalizedEmail),
        isNull(accessInvitation.usedAt),
        isNull(accessInvitation.revokedAt),
      ),
    );
  const createInvitation = db.insert(accessInvitation).values({
    id: invitationId,
    email: normalizedEmail,
    tokenHash,
    role: "member",
    locale,
    waitlistEntryId,
    invitedByUserId: actorUserId,
    expiresAt,
  });
  const audit = db.insert(accessAuditEvent).values({
    id: crypto.randomUUID(),
    actorUserId,
    targetEmail: normalizedEmail,
    action: entryId ? "waitlist.invited" : "invitation.created",
    role: "member",
  });

  await db.batch([
    revokeExisting,
    createInvitation,
    db
      .update(waitlistEntry)
      .set({
        status: "invited",
        invitedAt: now,
        acceptedAt: null,
        rejectedAt: null,
        actedByUserId: actorUserId,
      })
      .where(
        and(
          eq(waitlistEntry.id, waitlistEntryId),
          inArray(waitlistEntry.status, ["waiting", "invited", "rejected"]),
        ),
      ),
    audit,
  ]);

  return {
    id: invitationId,
    email: normalizedEmail,
    token,
    role: "member" as const,
    locale,
    expiresAt,
  };
}

async function ensureWaitlistEntry(
  db: Database,
  email: string,
  locale: Locale,
  actorUserId: string,
) {
  await db
    .insert(waitlistEntry)
    .values({
      id: crypto.randomUUID(),
      email,
      locale,
      source: "direct_invitation",
      actedByUserId: actorUserId,
    })
    .onConflictDoNothing({ target: waitlistEntry.email });

  const entry = await db.query.waitlistEntry.findFirst({
    columns: { id: true },
    where: eq(waitlistEntry.email, email),
  });
  if (!entry) throw new Error("Failed to create waitlist entry for invitation");
  return entry.id;
}
