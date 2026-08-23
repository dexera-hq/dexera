import type { AccessRole, AccessStatus } from "@dexera/db";
import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import type { Auth } from "./auth";

type Session = Auth["$Infer"]["Session"];

export function isAllowedOrigin(origin: string, configuredOrigin: string) {
  return origin === configuredOrigin || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/u.test(origin);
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
