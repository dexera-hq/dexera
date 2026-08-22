import {
  accessAuditEvent,
  accessInvitation,
  and,
  type Database,
  eq,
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
  locale: "en" | "fr";
  entryId?: string | null;
}) {
  const normalizedEmail = normalizeEmail(email);
  const token = createInvitationToken();
  const tokenHash = await hashToken(token);
  const invitationId = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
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
    waitlistEntryId: entryId,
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

  await db.batch(
    entryId
      ? [
          revokeExisting,
          createInvitation,
          db
            .update(waitlistEntry)
            .set({
              status: "invited",
              invitedAt: now,
              rejectedAt: null,
              actedByUserId: actorUserId,
            })
            .where(eq(waitlistEntry.id, entryId)),
          audit,
        ]
      : [revokeExisting, createInvitation, audit],
  );

  return {
    id: invitationId,
    email: normalizedEmail,
    token,
    role: "member" as const,
    locale,
    expiresAt,
  };
}
