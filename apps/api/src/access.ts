import {
  accessAuditEvent,
  accessInvitation,
  and,
  type AccessRole,
  type Database,
  eq,
  gt,
  isNull,
  waitlistEntry,
} from "@dexera/db";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export function isWaitlistEnabled(value: string | undefined) {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("Invalid waitlist configuration");
}

export function parseBootstrapAdmins(value: string | undefined) {
  return new Set((value ?? "").split(",").map(normalizeEmail).filter(Boolean));
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function createInvitationToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function findValidInvitation(db: Database, token: string | null, email?: string) {
  if (!token) return null;
  const tokenHash = await hashToken(token);
  const conditions = [
    eq(accessInvitation.tokenHash, tokenHash),
    isNull(accessInvitation.usedAt),
    isNull(accessInvitation.revokedAt),
    gt(accessInvitation.expiresAt, new Date()),
  ];
  if (email) conditions.push(eq(accessInvitation.email, normalizeEmail(email)));

  return db.query.accessInvitation.findFirst({ where: and(...conditions) });
}

export type RegistrationGrant = {
  role: AccessRole;
  verifiesEmail: boolean;
  invitationId?: string;
  waitlistEntryId?: string | null;
};

export async function resolveRegistrationGrant({
  db,
  email,
  invitationToken,
  waitlistEnabled,
  bootstrapAdmins,
}: {
  db: Database;
  email: string;
  invitationToken: string | null;
  waitlistEnabled: boolean;
  bootstrapAdmins: Set<string>;
}): Promise<RegistrationGrant | null> {
  const normalizedEmail = normalizeEmail(email);
  if (bootstrapAdmins.has(normalizedEmail)) return { role: "admin", verifiesEmail: false };

  const invitation = await findValidInvitation(db, invitationToken, normalizedEmail);
  if (invitation) {
    return {
      role: invitation.role,
      verifiesEmail: true,
      invitationId: invitation.id,
      waitlistEntryId: invitation.waitlistEntryId,
    };
  }

  return waitlistEnabled ? null : { role: "member", verifiesEmail: false };
}

export async function markInvitationAccepted(
  db: Database,
  grant: RegistrationGrant,
  userId: string,
  email: string,
) {
  if (!grant.invitationId) return;
  const now = new Date();
  await db.batch([
    db
      .update(accessInvitation)
      .set({ usedAt: now })
      .where(and(eq(accessInvitation.id, grant.invitationId), isNull(accessInvitation.usedAt))),
    ...(grant.waitlistEntryId
      ? [
          db
            .update(waitlistEntry)
            .set({ status: "accepted", acceptedAt: now, updatedAt: now })
            .where(eq(waitlistEntry.id, grant.waitlistEntryId)),
        ]
      : []),
    db.insert(accessAuditEvent).values({
      id: crypto.randomUUID(),
      targetUserId: userId,
      targetEmail: email,
      action: "invitation.redeemed",
      role: grant.role,
    }),
  ]);
}
