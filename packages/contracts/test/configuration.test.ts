import { describe, expect, it } from "vitest";

import {
  configurationIssueKeys,
  pagesRuntimeConfigurationSchema,
  productionDeploymentConfigurationSchema,
  workerRuntimeConfigurationSchema,
} from "../src";

const validProductionConfiguration = {
  BETTER_AUTH_SECRET: "b".repeat(32),
  BOOTSTRAP_ADMIN_EMAILS: "admin@example.com,second@example.com",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "c".repeat(20),
  GOOGLE_CLIENT_ID: "123-abc.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "g".repeat(16),
  PRODUCTION_API_URL: "https://api.usedexera.com",
  PRODUCTION_RESEND_FROM: "Dexera <noreply@send.usedexera.com>",
  PRODUCTION_TURNSTILE_SITE_KEY: "t".repeat(20),
  PRODUCTION_WAITLIST_ENABLED: "true",
  PRODUCTION_WEB_ORIGIN: "https://usedexera.com",
  RESEND_API_KEY: "re_12345",
  TURNSTILE_SECRET_KEY: "s".repeat(20),
};

describe("configuration contracts", () => {
  it("validates production and runtime configuration without exposing values", () => {
    expect(
      productionDeploymentConfigurationSchema.safeParse(validProductionConfiguration).success,
    ).toBe(true);
    expect(
      workerRuntimeConfigurationSchema.safeParse({
        BETTER_AUTH_SECRET: validProductionConfiguration.BETTER_AUTH_SECRET,
        BETTER_AUTH_URL: "http://localhost:8787",
        BOOTSTRAP_ADMIN_EMAILS: validProductionConfiguration.BOOTSTRAP_ADMIN_EMAILS,
        GOOGLE_CLIENT_ID: validProductionConfiguration.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: validProductionConfiguration.GOOGLE_CLIENT_SECRET,
        RESEND_API_KEY: validProductionConfiguration.RESEND_API_KEY,
        RESEND_API_URL: "http://127.0.0.1:8790",
        RESEND_FROM: "local@example.com",
        TURNSTILE_SECRET_KEY: validProductionConfiguration.TURNSTILE_SECRET_KEY,
        WAITLIST_ENABLED: "false",
        WEB_ORIGIN: "http://localhost:5173",
      }).success,
    ).toBe(true);
    expect(
      pagesRuntimeConfigurationSchema.safeParse({ API_ORIGIN: "http://127.0.0.1:8787" }).success,
    ).toBe(true);

    const secret = "secret-value-that-must-never-be-reported";
    const result = productionDeploymentConfigurationSchema.safeParse({
      ...validProductionConfiguration,
      CLOUDFLARE_API_TOKEN: secret,
      PRODUCTION_API_URL: "http://api.usedexera.com",
      PRODUCTION_WEB_ORIGIN: "https://api.usedexera.com",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const safeSummary = configurationIssueKeys(result.error).join(",");
    expect(safeSummary).toContain("PRODUCTION_API_URL");
    expect(safeSummary).toContain("PRODUCTION_WEB_ORIGIN");
    expect(safeSummary).not.toContain(secret);
  });

  it.each([
    ["missing value", { PRODUCTION_RESEND_FROM: undefined }],
    ["invalid boolean", { PRODUCTION_WAITLIST_ENABLED: "yes" }],
    ["insecure origin", { PRODUCTION_API_URL: "http://api.usedexera.com" }],
    ["origin path", { PRODUCTION_WEB_ORIGIN: "https://usedexera.com/path" }],
    ["whitespace", { GOOGLE_CLIENT_SECRET: ` ${"g".repeat(16)}` }],
    ["short auth secret", { BETTER_AUTH_SECRET: "short" }],
    ["invalid account", { CLOUDFLARE_ACCOUNT_ID: "not-an-account" }],
    ["invalid Google ID", { GOOGLE_CLIENT_ID: "google-client" }],
    ["invalid site key", { PRODUCTION_TURNSTILE_SITE_KEY: "short" }],
    ["invalid API key", { RESEND_API_KEY: "invalid-key" }],
    ["invalid sender", { PRODUCTION_RESEND_FROM: "Dexera <not-an-email>" }],
    ["invalid admin list", { BOOTSTRAP_ADMIN_EMAILS: "admin@example.com,not-an-email" }],
    ["duplicate admins", { BOOTSTRAP_ADMIN_EMAILS: "ADMIN@example.com,admin@example.com" }],
  ])("rejects %s in production configuration", (_name, override) => {
    expect(
      productionDeploymentConfigurationSchema.safeParse({
        ...validProductionConfiguration,
        ...override,
      }).success,
    ).toBe(false);
  });
});
