import { emailSchema, invitationTokenSchema, localeSchema } from "@dexera/contracts";
import { accessAuditEvent, type Database } from "@dexera/db";
import { normalizeLocale } from "@dexera/localization";
import { APIError, getOAuthState } from "better-auth/api";

import {
  isWaitlistEnabled,
  markInvitationAccepted,
  normalizeEmail,
  parseBootstrapAdmins,
  type RegistrationGrant,
  resolveRegistrationGrant,
} from "./access";

const REGISTRATION_REQUIRED_MESSAGE = "REGISTRATION_REQUIRES_INVITATION";

type RegistrationBindings = {
  BOOTSTRAP_ADMIN_EMAILS: string;
  WAITLIST_ENABLED: string;
};

type UserCandidate = {
  email: string;
  emailVerified: boolean;
  locale?: unknown;
};

export function createRegistrationAccess(bindings: RegistrationBindings, db: Database) {
  let pendingRegistration: { email: string; grant: RegistrationGrant } | null = null;

  async function resolveGrant(email: string, invitationToken: string | null) {
    return resolveRegistrationGrant({
      db,
      email,
      invitationToken,
      waitlistEnabled: isWaitlistEnabled(bindings.WAITLIST_ENABLED),
      bootstrapAdmins: parseBootstrapAdmins(bindings.BOOTSTRAP_ADMIN_EMAILS),
    });
  }

  return {
    async authorizeEmailSignUp(candidateEmail: string, invitationToken: string | null) {
      const candidateEmailResult = emailSchema.safeParse(candidateEmail);
      if (!candidateEmailResult.success) {
        throw new APIError("BAD_REQUEST", { message: "invalid_email" });
      }
      const email = normalizeEmail(candidateEmailResult.data);
      const grant = await resolveGrant(email, invitationToken);
      if (!grant) {
        throw new APIError("FORBIDDEN", { message: REGISTRATION_REQUIRED_MESSAGE });
      }
      pendingRegistration = { email, grant };
      return email;
    },

    async prepareUser(candidate: UserCandidate) {
      const email = normalizeEmail(candidate.email);
      const candidateLocale = localeSchema.safeParse(candidate.locale);
      let requestedLocale = candidateLocale.success ? candidateLocale.data : undefined;
      let isOAuthSignUp = false;
      let grant = pendingRegistration?.email === email ? pendingRegistration.grant : undefined;
      if (!grant) {
        const oauthState = await getOAuthState();
        const oauthLocale = localeSchema.safeParse(oauthState?.locale);
        if (oauthState?.requestSignUp && oauthLocale.success) requestedLocale = oauthLocale.data;
        const invitationTokenResult = invitationTokenSchema.safeParse(oauthState?.invitationToken);
        const invitationToken = invitationTokenResult.success ? invitationTokenResult.data : null;
        if (oauthState?.requestSignUp) {
          isOAuthSignUp = true;
          grant = (await resolveGrant(email, invitationToken)) ?? undefined;
        }
      }
      if (!grant) {
        const message = isOAuthSignUp
          ? "REGISTRATION_REQUIRES_INVITATION"
          : REGISTRATION_REQUIRED_MESSAGE;
        throw new APIError("FORBIDDEN", {
          code: message,
          message,
        });
      }
      pendingRegistration = { email, grant };
      return {
        data: {
          ...candidate,
          email,
          emailVerified: candidate.emailVerified || grant.verifiesEmail,
          role: grant.role,
          accessStatus: "active" as const,
          locale: normalizeLocale(requestedLocale),
        },
      };
    },

    async completeUser(created: { email: string; id: string }) {
      if (!pendingRegistration || pendingRegistration.email !== created.email) return;
      const { grant } = pendingRegistration;
      await markInvitationAccepted(db, grant, created.id, created.email);
      if (!grant.invitationId) {
        await db.insert(accessAuditEvent).values({
          id: crypto.randomUUID(),
          targetUserId: created.id,
          targetEmail: created.email,
          action: "user.registered",
          role: grant.role,
        });
      }
    },
  };
}
