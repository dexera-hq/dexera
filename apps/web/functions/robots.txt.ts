import { withBrowserSecurityHeaders } from "../security-headers";
import { invalidPagesConfigurationResponse, type PagesEnv } from "./env";
import { requestIdFor, withRequestId } from "./observability";

export function onRequest({
  env,
  request,
}: {
  env: Pick<PagesEnv, "API_ORIGIN">;
  request: Request;
}) {
  const requestId = requestIdFor(request);
  const configurationError = invalidPagesConfigurationResponse(env, requestId);
  if (configurationError) return configurationError;
  const origin = new URL(request.url).origin;
  return withBrowserSecurityHeaders(
    withRequestId(
      new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, {
        headers: { "content-type": "text/plain; charset=utf-8" },
      }),
      requestId,
    ),
    env.API_ORIGIN,
  );
}
