import { PRODUCTION_API_ORIGIN, PRODUCTION_WEB_ORIGIN } from "@dexera/contracts";

export const API_ORIGIN_PLACEHOLDER = "__DEXERA_API_ORIGIN__";
export { PRODUCTION_API_ORIGIN, PRODUCTION_WEB_ORIGIN };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

export function normalizeApiOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("API origin must be a valid absolute URL");
  }

  const isLoopback = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !isLoopback) {
    throw new Error("API origin must use HTTPS unless it is an explicit loopback origin");
  }
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.origin !== value
  ) {
    throw new Error("API origin must contain only a scheme, host, and optional port");
  }
  return url.origin;
}

export function contentSecurityPolicy(apiOrigin: string) {
  const origin = apiOrigin === API_ORIGIN_PLACEHOLDER ? apiOrigin : normalizeApiOrigin(apiOrigin);
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com/beacon.min.js",
    "script-src-attr 'none'",
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: https://lh3.googleusercontent.com",
    "media-src 'self'",
    "frame-src https://challenges.cloudflare.com",
    `connect-src 'self' ${origin} https://challenges.cloudflare.com`,
  ].join("; ");
}

export function browserSecurityHeaders(apiOrigin: string) {
  return {
    "Content-Security-Policy": contentSecurityPolicy(apiOrigin),
    "Permissions-Policy":
      "camera=(), display-capture=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  } as const;
}

export function withBrowserSecurityHeaders(response: Response, apiOrigin: string) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(browserSecurityHeaders(apiOrigin))) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

export function staticHeadersFile(apiOrigin: string) {
  const lines = ["/*"];
  for (const [name, value] of Object.entries(browserSecurityHeaders(apiOrigin))) {
    lines.push(`  ${name}: ${value}`);
  }
  return `${lines.join("\n")}\n`;
}
