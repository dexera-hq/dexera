import { pagesRuntimeConfigurationSchema, PRODUCTION_API_ORIGIN } from "@dexera/contracts";

import { withBrowserSecurityHeaders } from "../security-headers";
import { logPagesFailure, withRequestId } from "./observability";

export interface PagesEnv {
  API: Pick<Fetcher, "fetch">;
  API_ORIGIN: string;
  ASSETS: Pick<Fetcher, "fetch">;
}

export function pagesConfigurationFrom(env: Partial<PagesEnv>) {
  return { API_ORIGIN: env.API_ORIGIN };
}

export function invalidPagesConfigurationResponse(env: Partial<PagesEnv>, requestId: string) {
  if (pagesRuntimeConfigurationSchema.safeParse(pagesConfigurationFrom(env)).success) return null;
  logPagesFailure({
    event: "request.failed",
    requestId,
    status: 503,
    errorClass: "ConfigurationError",
  });
  return withBrowserSecurityHeaders(
    withRequestId(new Response("Service unavailable", { status: 503 }), requestId),
    PRODUCTION_API_ORIGIN,
  );
}
