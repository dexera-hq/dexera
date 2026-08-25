import {
  invitationInspectionInputSchema,
  accessUserSchema,
  waitlistInputSchema,
} from "@dexera/contracts";
import { eq, waitlistEntry } from "@dexera/db";
import { preferredLocale } from "@dexera/localization";
import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";

import { findValidInvitation, hashToken, isWaitlistEnabled, normalizeEmail } from "./access";
import { EmailQueuePublicationError, waitlistAcknowledgment } from "./email";
import type { AppEnv } from "./env";
import { clientIp, getSession, jsonValidationError } from "./http";
import { logFailure } from "./observability";
import { verifyTurnstile } from "./turnstile";

export const publicRoutes = new Hono<AppEnv>()
  .get("/health", (context) => context.json({ status: "ok", service: "api" } as const))
  .get("/ready", async (context) => {
    try {
      const result = await context.env.DB.prepare("SELECT 1 AS ready").first();
      if (!result || result.ready !== 1) throw new Error("Unexpected readiness result");
      return context.json({
        status: "ready",
        service: "api",
        dependencies: { d1: "ok" },
      } as const);
    } catch (error) {
      logFailure({
        event: "provider.failed",
        requestId: context.get("requestId"),
        method: context.req.method,
        route: "/ready",
        status: 503,
        provider: "cloudflare-d1",
        error,
      });
      return context.json({ error: "service_unavailable" } as const, 503);
    }
  })
  .get("/access/config", (context) =>
    context.json({ waitlistEnabled: isWaitlistEnabled(context.env.WAITLIST_ENABLED) } as const),
  )
  .get("/access/me", async (context) => {
    const session = await getSession(context.get("auth"), context.req.raw);
    if (!session) return context.json({ session: null } as const);
    const currentUser = accessUserSchema.safeParse(session.user);
    if (!currentUser.success) {
      logFailure({
        event: "request.failed",
        requestId: context.get("requestId"),
        method: context.req.method,
        route: "/access/me",
        status: 503,
        errorClass: "SessionValidationError",
      });
      return context.json({ error: "service_unavailable" } as const, 503);
    }
    return context.json({
      session: {
        user: {
          id: currentUser.data.id,
          name: currentUser.data.name,
          email: currentUser.data.email,
          role: currentUser.data.role,
          accessStatus: currentUser.data.accessStatus,
          locale: currentUser.data.locale,
        },
      },
    });
  })
  .post(
    "/waitlist",
    sValidator("json", waitlistInputSchema, (result, context) => {
      if (!result.success) return context.json({ error: "invalid_email" } as const, 400);
    }),
    async (context) => {
      const input = context.req.valid("json");
      const ipRate = await context.env.WAITLIST_RATE_LIMIT.limit({
        key: `ip:${clientIp(context.req.raw)}`,
      });
      const emailHash = await hashToken(normalizeEmail(input.email));
      const emailRate = await context.env.WAITLIST_RATE_LIMIT.limit({ key: `email:${emailHash}` });
      if (!ipRate.success || !emailRate.success) {
        return context.json({ error: "rate_limited" } as const, 429);
      }

      const verified = await verifyTurnstile({
        secret: context.env.TURNSTILE_SECRET_KEY,
        token: input.turnstileToken,
        remoteIp: context.req.header("cf-connecting-ip"),
        onProviderFailure: ({ errorClass, status }) =>
          logFailure({
            event: "provider.failed",
            requestId: context.get("requestId"),
            method: context.req.method,
            route: routePath(context, -1),
            status,
            provider: "turnstile",
            errorClass,
          }),
      });
      if (!verified) return context.json({ error: "turnstile_failed" } as const, 400);

      const email = normalizeEmail(input.email);
      const locale = input.locale ?? preferredLocale(context.req.header("accept-language"));
      const [created] = await context
        .get("db")
        .insert(waitlistEntry)
        .values({ id: crypto.randomUUID(), email, locale })
        .onConflictDoNothing({ target: waitlistEntry.email })
        .returning({ id: waitlistEntry.id });
      if (created) {
        try {
          await waitlistAcknowledgment(
            context.env,
            email,
            created.id,
            locale,
            context.get("requestId"),
          );
        } catch (error) {
          if (!(error instanceof EmailQueuePublicationError)) throw error;
          return context.json(
            {
              error: "email_not_queued",
              committed: true,
              resource: { kind: "waitlist_entry", id: created.id },
            } as const,
            409,
          );
        }
      } else {
        await context
          .get("db")
          .update(waitlistEntry)
          .set({ locale })
          .where(eq(waitlistEntry.email, email));
      }
      return context.json({
        success: true,
        message: "waitlist_joined",
      } as const);
    },
  )
  .post(
    "/invitations/inspect",
    sValidator("json", invitationInspectionInputSchema, (result, context) => {
      if (!result.success) return context.json({ valid: false } as const);
    }),
    async (context) => {
      const { token } = context.req.valid("json");
      const invitation = await findValidInvitation(context.get("db"), token);
      if (!invitation) return context.json({ valid: false } as const);
      return context.json({
        valid: true,
        email: invitation.email,
        role: invitation.role,
        locale: invitation.locale,
        expiresAt: invitation.expiresAt,
      } as const);
    },
  );

publicRoutes.onError((error, context) => {
  if (
    error instanceof HTTPException &&
    error.status === 400 &&
    context.req.path === "/invitations/inspect"
  ) {
    return context.json({ valid: false } as const);
  }
  return jsonValidationError("invalid_email")(error, context);
});
