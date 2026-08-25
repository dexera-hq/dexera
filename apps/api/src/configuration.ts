import { workerRuntimeConfigurationSchema } from "@dexera/contracts";

import type { Bindings } from "./env";

export function workerConfigurationFrom(bindings: Partial<Bindings>) {
  const configuration = {
    BETTER_AUTH_SECRET: bindings.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: bindings.BETTER_AUTH_URL,
    BOOTSTRAP_ADMIN_EMAILS: bindings.BOOTSTRAP_ADMIN_EMAILS,
    GOOGLE_CLIENT_ID: bindings.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: bindings.GOOGLE_CLIENT_SECRET,
    RESEND_API_KEY: bindings.RESEND_API_KEY,
    RESEND_FROM: bindings.RESEND_FROM,
    TURNSTILE_SECRET_KEY: bindings.TURNSTILE_SECRET_KEY,
    WAITLIST_ENABLED: bindings.WAITLIST_ENABLED,
    WEB_ORIGIN: bindings.WEB_ORIGIN,
  };
  if (bindings.RESEND_API_URL === undefined) return configuration;
  return { ...configuration, RESEND_API_URL: bindings.RESEND_API_URL };
}

export function hasValidWorkerConfiguration(bindings: Partial<Bindings>) {
  return workerRuntimeConfigurationSchema.safeParse(workerConfigurationFrom(bindings)).success;
}
