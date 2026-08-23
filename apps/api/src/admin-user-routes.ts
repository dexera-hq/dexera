import { accessUpdateInputSchema } from "@dexera/contracts";
import { accessAuditEvent, eq, user } from "@dexera/db";
import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";

import type { AppEnv } from "./env";
import { getSession, jsonValidationError } from "./http";

export const adminUserRoutes = new Hono<AppEnv>().patch(
  "/users/:id/access",
  sValidator("json", accessUpdateInputSchema, (result, context) => {
    if (!result.success) return context.json({ error: "invalid_access_status" } as const, 400);
  }),
  async (context) => {
    const input = context.req.valid("json");
    const session = (await getSession(context.get("auth"), context.req.raw))!;
    const db = context.get("db");
    const target = await db.query.user.findFirst({ where: eq(user.id, context.req.param("id")) });
    if (!target) return context.json({ error: "user_not_found" } as const, 404);
    if (target.role === "admin") {
      return context.json({ error: "admin_access_immutable" } as const, 400);
    }
    await db.batch([
      db.update(user).set({ accessStatus: input.status }).where(eq(user.id, target.id)),
      db.insert(accessAuditEvent).values({
        id: crypto.randomUUID(),
        actorUserId: session.user.id,
        targetUserId: target.id,
        targetEmail: target.email,
        action: `access.${input.status}`,
        role: target.role,
      }),
    ]);
    return context.json({ success: true } as const);
  },
);

adminUserRoutes.onError(jsonValidationError("invalid_access_status"));
