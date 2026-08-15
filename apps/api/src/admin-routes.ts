import { Hono } from "hono";

import { adminInvitationRoutes } from "./admin-invitation-routes";
import { adminUserRoutes } from "./admin-user-routes";
import { adminWaitlistRoutes } from "./admin-waitlist-routes";
import type { AppEnv } from "./env";
import { getSession, isAdminSession } from "./http";

const admin = new Hono<AppEnv>().use("*", async (context, next) => {
  const session = await getSession(context.get("auth"), context.req.raw);
  if (!session) return context.json({ error: "Unauthorized" }, 401);
  if (!isAdminSession(session)) return context.json({ error: "Forbidden" }, 403);
  await next();
});

export const adminRoutes = admin
  .route("/", adminWaitlistRoutes)
  .route("/", adminInvitationRoutes)
  .route("/", adminUserRoutes);
