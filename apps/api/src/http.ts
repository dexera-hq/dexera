import type { AccessRole, AccessStatus } from "@dexera/db";
import type { z } from "zod";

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

export async function readJson<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<z.infer<T> | null> {
  try {
    return schema.parse(await request.json());
  } catch {
    return null;
  }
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
