import { createDatabase, type Database } from "@dexera/db";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";

import { createRegistrationAccess } from "./auth-registration";
import { sendEmail } from "./email";

export type AuthBindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  BOOTSTRAP_ADMIN_EMAILS: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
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
  const registration = createRegistrationAccess(bindings, db);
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
    socialProviders: {
      google: {
        clientId: bindings.GOOGLE_CLIENT_ID,
        clientSecret: bindings.GOOGLE_CLIENT_SECRET,
        disableImplicitSignUp: true,
      },
    },
    account: {
      encryptOAuthTokens: true,
      storeStateStrategy: "cookie",
      accountLinking: {
        enabled: true,
        allowDifferentEmails: false,
        requireLocalEmailVerified: true,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path !== "/sign-up/email") return;
        const invitationToken =
          context.request?.headers.get("x-dexera-invite") ??
          context.headers?.get("x-dexera-invite") ??
          null;
        context.body.email = await registration.authorizeEmailSignUp(
          context.body.email,
          invitationToken,
        );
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
          before: registration.prepareUser,
          after: registration.completeUser,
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
