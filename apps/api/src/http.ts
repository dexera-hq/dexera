import type { AccessRole, AccessStatus } from "@dexera/db";
import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import type { Auth } from "./auth";

type Session = Auth["$Infer"]["Session"];

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site"]);
const LOOPBACK_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/u;

export function isAllowedOrigin(origin: string, configuredOrigin: string) {
  return (
    origin === configuredOrigin ||
    (LOOPBACK_ORIGIN.test(configuredOrigin) && LOOPBACK_ORIGIN.test(origin))
  );
}

export function isAuthenticCustomRequest(request: Request, configuredOrigin: string) {
  if (!UNSAFE_METHODS.has(request.method.toUpperCase())) return true;
  if (new URL(request.url).pathname.startsWith("/api/auth/")) return true;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && !ALLOWED_FETCH_SITES.has(fetchSite)) return false;

  const origin = request.headers.get("origin");
  if (origin !== null) return isAllowedOrigin(origin, configuredOrigin);

  const referer = request.headers.get("referer");
  if (referer !== null) {
    try {
      return isAllowedOrigin(new URL(referer).origin, configuredOrigin);
    } catch {
      return false;
    }
  }

  // Fetch Metadata identifies browser traffic. Requests without any browser provenance
  // headers are reserved for intentional server-to-server and service-binding clients.
  return fetchSite === null;
}

export function clientIp(request: Request) {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

export function safeLimit(value: string | undefined) {
  const parsed = Number(value ?? 25);
  return Math.min(Math.max(Number.isFinite(parsed) ? parsed : 25, 1), 50);
}

export function jsonValidationError(code: string): ErrorHandler {
  return (error, context) => {
    if (error instanceof HTTPException && error.status === 400) {
      return context.json({ error: code }, 400);
    }
    throw error;
  };
}

export function jsonValidationErrorCode(request: Request) {
  const { pathname } = new URL(request.url);
  if (request.method === "PATCH" && /^\/admin\/users\/[^/]+\/access$/u.test(pathname)) {
    return "invalid_access_status";
  }
  if (
    request.method === "POST" &&
    (pathname === "/waitlist" || pathname === "/admin/invitations")
  ) {
    return "invalid_email";
  }
  return null;
}

export function getSession(auth: Auth, request: Request) {
  return auth.api.getSession({ headers: request.headers });
}

export function isAdminSession(session: Session | null): session is Session {
  return Boolean(
    session &&
    (session.user as Session["user"] & { role?: AccessRole; accessStatus?: AccessStatus }).role ===
      "admin" &&
    (session.user as Session["user"] & { accessStatus?: AccessStatus }).accessStatus === "active",
  );
}
