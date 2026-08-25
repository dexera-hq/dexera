import { accessUserSchema, type AccessUser } from "@dexera/contracts";
import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import type { Auth } from "./auth";

type Session = Auth["$Infer"]["Session"];
type SessionLoader = {
  api: {
    getSession(input: { headers: Headers }): Promise<Session | null>;
  };
};
type SessionCandidate = { user: Partial<AccessUser> };

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const ALLOWED_FETCH_SITES = new Set(["same-origin", "same-site"]);
const LOOPBACK_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/u;

function isLoopbackOriginPair(origin: string, configuredOrigin: string) {
  return LOOPBACK_ORIGIN.test(configuredOrigin) && LOOPBACK_ORIGIN.test(origin);
}

export function isAllowedOrigin(origin: string, configuredOrigin: string) {
  return origin === configuredOrigin || isLoopbackOriginPair(origin, configuredOrigin);
}

export function isAuthenticCustomRequest(request: Request, configuredOrigin: string) {
  if (!UNSAFE_METHODS.has(request.method.toUpperCase())) return true;
  if (new URL(request.url).pathname.startsWith("/api/auth/")) return true;

  let provenanceOrigin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  if (provenanceOrigin === null && referer !== null) {
    try {
      provenanceOrigin = new URL(referer).origin;
    } catch {
      return false;
    }
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  const allowedLoopbackRequest =
    fetchSite === "cross-site" &&
    provenanceOrigin !== null &&
    isLoopbackOriginPair(provenanceOrigin, configuredOrigin);
  if (fetchSite !== null && !ALLOWED_FETCH_SITES.has(fetchSite) && !allowedLoopbackRequest) {
    return false;
  }
  if (provenanceOrigin !== null) return isAllowedOrigin(provenanceOrigin, configuredOrigin);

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

export function getSession(auth: SessionLoader, request: Request) {
  return auth.api.getSession({ headers: request.headers });
}

export function isAdminSession(
  session: SessionCandidate | null,
): session is SessionCandidate & { user: AccessUser } {
  if (!session) return false;
  const user = accessUserSchema.safeParse(session.user);
  return user.success && user.data.role === "admin" && user.data.accessStatus === "active";
}
