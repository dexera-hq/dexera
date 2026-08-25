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
      new Response(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n  <url><loc>${origin}/en</loc><xhtml:link rel="alternate" hreflang="en" href="${origin}/en"/><xhtml:link rel="alternate" hreflang="fr" href="${origin}/fr"/></url>\n  <url><loc>${origin}/fr</loc><xhtml:link rel="alternate" hreflang="en" href="${origin}/en"/><xhtml:link rel="alternate" hreflang="fr" href="${origin}/fr"/></url>\n</urlset>`,
        { headers: { "content-type": "application/xml; charset=utf-8" } },
      ),
      requestId,
    ),
    env.API_ORIGIN,
  );
}
