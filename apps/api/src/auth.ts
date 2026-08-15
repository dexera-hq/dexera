import { accessAuditEvent, createDatabase, type Database } from "@dexera/db";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";

import {
  isWaitlistEnabled,
  markInvitationAccepted,
  normalizeEmail,
  parseBootstrapAdmins,
  type RegistrationGrant,
  resolveRegistrationGrant,
} from "./access";
import { sendEmail } from "./email";

export type AuthBindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  BOOTSTRAP_ADMIN_EMAILS: string;
  RESEND_API_KEY: string;
  RESEND_FROM: string;
  WAITLIST_ENABLED: string;
  WEB_ORIGIN: string;
};

export function createAuth(
  bindings: AuthBindings,
  db: Database,
  waitUntil: (promise: Promise<unknown>) => void,
) {
  let pendingRegistration: { email: string; grant: RegistrationGrant } | null = null;
  const emailBindings = {
    RESEND_API_KEY: bindings.RESEND_API_KEY,
    RESEND_FROM: bindings.RESEND_FROM,
    WEB_ORIGIN: bindings.WEB_ORIGIN,
  };

  return betterAuth({
    appName: "Dexera",
    baseURL: bindings.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: bindings.BETTER_AUTH_SECRET,
    trustedOrigins: [bindings.WEB_ORIGIN],
    database: drizzleAdapter(db, { provider: "sqlite" }),
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: { handler: waitUntil },
      cookiePrefix: "dexera",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: bindings.BETTER_AUTH_URL.startsWith("https://"),
      },
    },
    rateLimit: { enabled: true, window: 60, max: 10 },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path !== "/sign-up/email") return;
        const candidateEmail = context.body.email;
        if (typeof candidateEmail !== "string") {
          throw new APIError("BAD_REQUEST", { message: "Enter a valid email address." });
        }
        const email = normalizeEmail(candidateEmail);
        const invitationToken =
          context.request?.headers.get("x-dexera-invite") ??
          context.headers?.get("x-dexera-invite") ??
          null;
        const grant = await resolveRegistrationGrant({
          db,
          email,
          invitationToken,
          waitlistEnabled: isWaitlistEnabled(bindings.WAITLIST_ENABLED),
          bootstrapAdmins: parseBootstrapAdmins(bindings.BOOTSTRAP_ADMIN_EMAILS),
        });
        if (!grant) {
          throw new APIError("FORBIDDEN", { message: "Registration requires an invitation." });
        }
        pendingRegistration = { email, grant };
        context.body.email = email;
      }),
    },
    user: {
      additionalFields: {
        role: { type: ["admin", "tester", "member"], input: false, defaultValue: "member" },
        accessStatus: { type: ["active", "revoked"], input: false, defaultValue: "active" },
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url, token }) {
        if (user.emailVerified) return;
        waitUntil(
          sendEmail(emailBindings, {
            to: user.email,
            subject: "Verify your Dexera email",
            heading: "Verify your email.",
            body: "Confirm your email address to finish creating your Dexera account.",
            action: { label: "Verify email", url },
            idempotencyKey: `verify-${token}`,
          }),
        );
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url, token }) {
        waitUntil(
          sendEmail(emailBindings, {
            to: user.email,
            subject: "Reset your Dexera password",
            heading: "Reset your password.",
            body: "Use this private link within one hour. If you did not request a reset, you can ignore this email.",
            action: { label: "Reset password", url },
            idempotencyKey: `password-reset-${token}`,
          }),
        );
      },
    },
    databaseHooks: {
      user: {
        create: {
          async before(candidate) {
            const email = normalizeEmail(candidate.email);
            if (!pendingRegistration || pendingRegistration.email !== email) {
              throw new APIError("FORBIDDEN", { message: "Registration requires an invitation." });
            }
            const { grant } = pendingRegistration;
            return {
              data: {
                ...candidate,
                email,
                emailVerified: grant.verifiesEmail,
                role: grant.role,
                accessStatus: "active",
              },
            };
          },
          async after(created) {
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
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export function createAuthForBindings(
  bindings: AuthBindings,
  waitUntil: (promise: Promise<unknown>) => void,
) {
  const db = createDatabase(bindings.DB);
  return { auth: createAuth(bindings, db, waitUntil), db };
}
