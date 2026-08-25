import {
  accessRoles,
  accessStatuses,
  INVITATION_TOKEN_HEADER,
  localeSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  supportedLocales,
} from "@dexera/contracts";
import { createDatabase, type Database } from "@dexera/db";
import { normalizeLocale } from "@dexera/localization";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { z } from "zod";

import { createRegistrationAccess } from "./auth-registration";
import { passwordResetEmail, verificationEmail } from "./email";
import type { EmailBindings } from "./email-config";
import type { DeferTask } from "./observability";

export type AuthBindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  BOOTSTRAP_ADMIN_EMAILS: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY: string;
  RESEND_API_URL?: string;
  RESEND_FROM: string;
  WAITLIST_ENABLED: string;
  WEB_ORIGIN: string;
  EMAIL_QUEUE: Queue<import("@dexera/contracts").EmailJob>;
};

export type AuthFailureReporter = (errorClass: string) => void;

const authUserLocaleSchema = z.object({ locale: localeSchema.optional() });
type AuthUserInput = { email: string };

function localeFromAuthUser(user: AuthUserInput) {
  const result = authUserLocaleSchema.safeParse(user);
  return normalizeLocale(result.success ? result.data.locale : undefined);
}

function betterAuthProviderErrorClass(message: string) {
  if (message === "") return "ProviderRequestError";
  if (message === "Unable to get user info") return "ProviderResponseError";
  return null;
}

export function createAuth(
  bindings: AuthBindings,
  db: Database,
  defer: DeferTask,
  reportFailure: AuthFailureReporter,
  requestId: string,
) {
  const registration = createRegistrationAccess(bindings, db);
  const emailBindings: EmailBindings = {
    RESEND_API_KEY: bindings.RESEND_API_KEY,
    RESEND_FROM: bindings.RESEND_FROM,
    WEB_ORIGIN: bindings.WEB_ORIGIN,
    EMAIL_QUEUE: bindings.EMAIL_QUEUE,
  };
  if (bindings.RESEND_API_URL) emailBindings.RESEND_API_URL = bindings.RESEND_API_URL;

  return betterAuth({
    appName: "Dexera",
    baseURL: bindings.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: bindings.BETTER_AUTH_SECRET,
    trustedOrigins: [bindings.WEB_ORIGIN],
    logger: {
      level: "error",
      log(level, message) {
        const errorClass = level === "error" ? betterAuthProviderErrorClass(message) : null;
        if (errorClass) reportFailure(errorClass);
      },
    },
    database: drizzleAdapter(db, { provider: "sqlite" }),
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      backgroundTasks: { handler: (promise) => defer(promise) },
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
          context.request?.headers.get(INVITATION_TOKEN_HEADER) ??
          context.headers?.get(INVITATION_TOKEN_HEADER) ??
          null;
        context.body.email = await registration.authorizeEmailSignUp(
          context.body.email,
          invitationToken,
        );
      }),
    },
    user: {
      additionalFields: {
        role: { type: [...accessRoles], input: false, defaultValue: "member" },
        accessStatus: { type: [...accessStatuses], input: false, defaultValue: "active" },
        locale: { type: [...supportedLocales], input: true, defaultValue: "en" },
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      async sendVerificationEmail({ user, url, token }) {
        if (user.emailVerified) return;
        const locale = localeFromAuthUser(user);
        defer(verificationEmail(emailBindings, user.email, url, token, locale, requestId), {
          provider: "cloudflare-queues",
        });
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url, token }) {
        const locale = localeFromAuthUser(user);
        defer(passwordResetEmail(emailBindings, user.email, url, token, locale, requestId), {
          provider: "cloudflare-queues",
        });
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
  defer: DeferTask,
  reportFailure: AuthFailureReporter,
  requestId = crypto.randomUUID(),
) {
  const db = createDatabase(bindings.DB);
  return { auth: createAuth(bindings, db, defer, reportFailure, requestId), db };
}
