import { accessAuditEvent, eq, user } from "@dexera/db";
import { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "./env";
import { getSession, readJson } from "./http";

const accessInput = z.object({ status: z.enum(["active", "revoked"]) });

export const adminUserRoutes = new Hono<AppEnv>().patch("/users/:id/access", async (context) => {
  const input = await readJson(context.req.raw, accessInput);
  if (!input) return context.json({ error: "Invalid access status." }, 400);
  const session = (await getSession(context.get("auth"), context.req.raw))!;
  const db = context.get("db");
  const target = await db.query.user.findFirst({ where: eq(user.id, context.req.param("id")) });
  if (!target) return context.json({ error: "User not found." }, 404);
  if (target.role === "admin") {
    return context.json({ error: "Admin access cannot be changed here." }, 400);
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
  return context.json({ success: true });
});
