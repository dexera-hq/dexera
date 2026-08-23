import { z } from "zod";

export const PRODUCTION_API_ORIGIN = "https://api.usedexera.com";
export const PRODUCTION_WEB_ORIGIN = "https://usedexera.com";

const trimlessString = z.string().refine((value) => value === value.trim(), {
  error: "must_not_have_surrounding_whitespace",
});
const configurationEmailSchema = z.string().email().max(320);
const secretSchema = (minimumLength: number) =>
  trimlessString.min(minimumLength, { error: "secret_too_short" });

export const booleanStringSchema = z.enum(["true", "false"]);
export const cloudflareAccountIdSchema = trimlessString.regex(/^[0-9a-f]{32}$/u, {
  error: "invalid_cloudflare_account_id",
});
export const googleClientIdSchema = trimlessString.regex(
  /^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/u,
  { error: "invalid_google_client_id" },
);
export const turnstileSiteKeySchema = trimlessString.regex(/^[A-Za-z0-9_-]{20,}$/u, {
  error: "invalid_turnstile_site_key",
});
export const betterAuthSecretSchema = secretSchema(32);
export const cloudflareApiTokenSchema = secretSchema(20);
export const googleClientSecretSchema = secretSchema(16);
export const resendApiKeySchema = secretSchema(8).startsWith("re_", {
  error: "invalid_resend_api_key",
});
export const turnstileSecretKeySchema = secretSchema(20);

function isRuntimeOrigin(value: string) {
  try {
    const url = new URL(value);
    const loopback =
      url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    return (
      (url.protocol === "https:" || loopback) &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      url.origin === value
    );
  } catch {
    return false;
  }
}

export const runtimeOriginSchema = trimlessString.refine(isRuntimeOrigin, {
  error: "invalid_runtime_origin",
});

function validateBootstrapAdminEmails(
  value: string,
  context: z.RefinementCtx,
  allowEmpty: boolean,
) {
  if (allowEmpty && value === "") return;
  const entries = value.split(",");
  const normalized = entries.map((entry) => entry.trim().toLowerCase());
  if (
    entries.length === 0 ||
    normalized.some((entry) => !configurationEmailSchema.safeParse(entry).success) ||
    new Set(normalized).size !== normalized.length
  ) {
    context.addIssue({ code: "custom", message: "invalid_bootstrap_admin_emails" });
  }
}

export const bootstrapAdminEmailsSchema = trimlessString.superRefine((value, context) =>
  validateBootstrapAdminEmails(value, context, false),
);
export const runtimeBootstrapAdminEmailsSchema = trimlessString.superRefine((value, context) =>
  validateBootstrapAdminEmails(value, context, true),
);

export const resendSenderSchema = trimlessString.superRefine((value, context) => {
  const named = /^(.+?)\s*<([^<>]+)>$/u.exec(value);
  const address = named?.[2] ?? value;
  const validName = !named || named[1]!.trim().length > 0;
  if (!validName || !configurationEmailSchema.safeParse(address).success) {
    context.addIssue({ code: "custom", message: "invalid_resend_sender" });
  }
});

export const workerRuntimeConfigurationSchema = z
  .object({
    BETTER_AUTH_SECRET: betterAuthSecretSchema,
    BETTER_AUTH_URL: runtimeOriginSchema,
    BOOTSTRAP_ADMIN_EMAILS: runtimeBootstrapAdminEmailsSchema,
    GOOGLE_CLIENT_ID: googleClientIdSchema,
    GOOGLE_CLIENT_SECRET: googleClientSecretSchema,
    RESEND_API_KEY: resendApiKeySchema,
    RESEND_API_URL: runtimeOriginSchema.optional(),
    RESEND_FROM: resendSenderSchema,
    TURNSTILE_SECRET_KEY: turnstileSecretKeySchema,
    WAITLIST_ENABLED: booleanStringSchema,
    WEB_ORIGIN: runtimeOriginSchema,
  })
  .strict();
export type WorkerRuntimeConfiguration = z.infer<typeof workerRuntimeConfigurationSchema>;

export const pagesRuntimeConfigurationSchema = z
  .object({ API_ORIGIN: runtimeOriginSchema })
  .strict();
export type PagesRuntimeConfiguration = z.infer<typeof pagesRuntimeConfigurationSchema>;

export const productionDeploymentConfigurationSchema = z
  .object({
    BETTER_AUTH_SECRET: betterAuthSecretSchema,
    BOOTSTRAP_ADMIN_EMAILS: bootstrapAdminEmailsSchema,
    CLOUDFLARE_ACCOUNT_ID: cloudflareAccountIdSchema,
    CLOUDFLARE_API_TOKEN: cloudflareApiTokenSchema,
    GOOGLE_CLIENT_ID: googleClientIdSchema,
    GOOGLE_CLIENT_SECRET: googleClientSecretSchema,
    PRODUCTION_API_URL: z.literal(PRODUCTION_API_ORIGIN),
    PRODUCTION_RESEND_FROM: resendSenderSchema,
    PRODUCTION_TURNSTILE_SITE_KEY: turnstileSiteKeySchema,
    PRODUCTION_WAITLIST_ENABLED: booleanStringSchema,
    PRODUCTION_WEB_ORIGIN: z.literal(PRODUCTION_WEB_ORIGIN),
    RESEND_API_KEY: resendApiKeySchema,
    TURNSTILE_SECRET_KEY: turnstileSecretKeySchema,
  })
  .strict();
export type ProductionDeploymentConfiguration = z.infer<
  typeof productionDeploymentConfigurationSchema
>;

export function configurationIssueKeys(error: z.ZodError) {
  return [...new Set(error.issues.map((issue) => String(issue.path[0] ?? "configuration")))].sort();
}
