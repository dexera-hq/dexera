import { eq, type AccessRole, type AccessStatus, waitlistEntry } from "@dexera/db";
import { preferredLocale } from "@dexera/localization";
import { Hono } from "hono";
import { z } from "zod";

import { findValidInvitation, hashToken, isWaitlistEnabled, normalizeEmail } from "./access";
import { waitlistAcknowledgment } from "./email";
import type { AppEnv } from "./env";
import { clientIp, getSession, readJson } from "./http";
import { verifyTurnstile } from "./turnstile";

const waitlistInput = z.object({
  email: z.string().trim().email().max(320),
  turnstileToken: z.string().min(1).max(2048),
  locale: z.enum(["en", "fr"]).optional(),
});

export const publicRoutes = new Hono<AppEnv>()
  .get("/health", (context) => context.json({ status: "ok", service: "api" } as const))
  .get("/access/config", (context) =>
    context.json({ waitlistEnabled: isWaitlistEnabled(context.env.WAITLIST_ENABLED) } as const),
  )
  .get("/access/me", async (context) => {
    const session = await getSession(context.get("auth"), context.req.raw);
    if (!session) return context.json({ session: null } as const);
    const currentUser = session.user as typeof session.user & {
      role: AccessRole;
      accessStatus: AccessStatus;
      locale: "en" | "fr";
    };
    return context.json({
      session: {
        user: {
          id: currentUser.id,
          name: currentUser.name,
          email: currentUser.email,
          role: currentUser.role,
          accessStatus: currentUser.accessStatus,
          locale: currentUser.locale,
        },
      },
    });
  })
  .post("/waitlist", async (context) => {
    const input = await readJson(context.req.raw, waitlistInput);
    if (!input) return context.json({ error: "invalid_email" }, 400);

    const ipRate = await context.env.WAITLIST_RATE_LIMIT.limit({
      key: `ip:${clientIp(context.req.raw)}`,
    });
    const emailHash = await hashToken(normalizeEmail(input.email));
    const emailRate = await context.env.WAITLIST_RATE_LIMIT.limit({ key: `email:${emailHash}` });
    if (!ipRate.success || !emailRate.success) {
      return context.json({ error: "rate_limited" }, 429);
    }

    const verified = await verifyTurnstile({
      secret: context.env.TURNSTILE_SECRET_KEY,
      token: input.turnstileToken,
      remoteIp: context.req.header("cf-connecting-ip"),
    });
    if (!verified) return context.json({ error: "turnstile_failed" }, 400);

    const email = normalizeEmail(input.email);
    const locale = input.locale ?? preferredLocale(context.req.header("accept-language"));
    const [created] = await context
      .get("db")
      .insert(waitlistEntry)
      .values({ id: crypto.randomUUID(), email, locale })
      .onConflictDoNothing({ target: waitlistEntry.email })
      .returning({ id: waitlistEntry.id });
    if (created) {
      context.executionCtx.waitUntil(
        waitlistAcknowledgment(context.env, email, created.id, locale),
      );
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
  })
  .get("/invitations/inspect", async (context) => {
    const token = context.req.query("token");
    if (!token || token.length > 256) return context.json({ valid: false } as const);
    const invitation = await findValidInvitation(context.get("db"), token);
    if (!invitation) return context.json({ valid: false } as const);
    return context.json({
      valid: true,
      email: invitation.email,
      role: invitation.role,
      locale: invitation.locale,
      expiresAt: invitation.expiresAt,
    } as const);
  });
