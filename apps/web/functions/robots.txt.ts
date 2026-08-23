import { withBrowserSecurityHeaders } from "../security-headers";
import type { PagesEnv } from "./env";

export function onRequest({ env, request }: { env: PagesEnv; request: Request }) {
  const origin = new URL(request.url).origin;
  return withBrowserSecurityHeaders(
    new Response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, {
      headers: { "content-type": "text/plain; charset=utf-8" },
    }),
    env.API_ORIGIN,
  );
}
