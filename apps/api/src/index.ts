import { INVITATION_TOKEN_HEADER, REQUEST_ID_HEADER, requestIdSchema } from "@dexera/contracts";
import { createDatabase } from "@dexera/db";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import { secureHeaders } from "hono/secure-headers";

import { adminRoutes } from "./admin-routes";
import { createAuth } from "./auth";
import { hasValidWorkerConfiguration } from "./configuration";
import { consumeEmailBatch } from "./email";
import type { AppEnv, Bindings } from "./env";
import {
  clientIp,
  isAllowedOrigin,
  isAuthenticCustomRequest,
  jsonValidationErrorCode,
} from "./http";
import { logFailure, observeBackgroundTask, providerFromError } from "./observability";
import { publicRoutes } from "./public-routes";
import { verifyTurnstile } from "./turnstile";

export type { Bindings } from "./env";

const app = new Hono<AppEnv>()
  .use(async (context, next) => {
    const parsedRequestId = requestIdSchema.safeParse(context.req.header(REQUEST_ID_HEADER));
    const requestId = parsedRequestId.success ? parsedRequestId.data : crypto.randomUUID();
    context.set("requestId", requestId);
    context.set("defer", (promise, details = {}) => {
      context.executionCtx.waitUntil(
        observeBackgroundTask(promise, {
          requestId,
          method: context.req.method,
          route: routePath(context, -1),
          provider: details.provider,
        }),
      );
    });
    try {
      await next();
    } finally {
      context.header(REQUEST_ID_HEADER, requestId);
    }
  })
  .use(async (context, next) => {
    if (!hasValidWorkerConfiguration(context.env)) {
      logFailure({
        event: "request.failed",
        requestId: context.get("requestId"),
        method: context.req.method,
        route: routePath(context, -1),
        status: 503,
        errorClass: "ConfigurationError",
      });
      return context.json({ error: "service_unavailable" } as const, 503);
    }
    await next();
  })
  .use(secureHeaders())
  .use(
    cors({
      origin: (origin, context) =>
        isAllowedOrigin(origin, context.env.WEB_ORIGIN) ? origin : context.env.WEB_ORIGIN,
      credentials: true,
      allowHeaders: [
        "Content-Type",
        REQUEST_ID_HEADER,
        INVITATION_TOKEN_HEADER,
        "x-turnstile-token",
      ],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      exposeHeaders: [REQUEST_ID_HEADER],
    }),
  )
  .use(async (context, next) => {
    if (!isAuthenticCustomRequest(context.req.raw, context.env.WEB_ORIGIN)) {
      return context.json({ error: "forbidden" } as const, 403);
    }
    await next();
  })
  .use(async (context, next) => {
    const db = createDatabase(context.env.DB);
    const path = new URL(context.req.url).pathname;
    const provider = path === "/api/auth/callback/google" ? "google" : undefined;
    const auth = createAuth(
      context.env,
      db,
      context.get("defer"),
      (errorClass) =>
        logFailure({
          event: provider ? "provider.failed" : "request.failed",
          requestId: context.get("requestId"),
          method: context.req.method,
          route: routePath(context, -1),
          provider,
          errorClass,
        }),
      context.get("requestId"),
    );
    context.set("db", db);
    context.set("auth", auth);
    await next();
  });

app.use("/api/auth/*", async (context, next) => {
  const path = new URL(context.req.url).pathname;
  if (context.req.method === "POST") {
    const rate = await context.env.AUTH_RATE_LIMIT.limit({
      key: `${path}:${clientIp(context.req.raw)}`,
    });
    if (!rate.success) return context.json({ error: "rate_limited" }, 429);
  }
  if (path.endsWith("/sign-up/email")) {
    const verified = await verifyTurnstile({
      secret: context.env.TURNSTILE_SECRET_KEY,
      token: context.req.header("x-turnstile-token"),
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
    if (!verified) return context.json({ error: "turnstile_failed" }, 400);
  }
  await next();
});

app.on(["GET", "POST"], "/api/auth/*", (context) => context.get("auth").handler(context.req.raw));

const routes = app.route("/", publicRoutes).route("/admin", adminRoutes);

routes.notFound((context) => context.json({ error: "not_found" }, 404));
routes.onError((error, context) => {
  const validationCode = jsonValidationErrorCode(context.req.raw);
  if (validationCode && error instanceof HTTPException && error.status === 400) {
    return context.json({ error: validationCode }, 400);
  }
  logFailure({
    event: "request.failed",
    requestId: context.get("requestId"),
    method: context.req.method,
    route: routePath(context, -1),
    status: 500,
    provider: providerFromError(error),
    error,
  });
  return context.json({ error: "request_failed" }, 500);
});

export type AppType = typeof routes;

async function consumeValidatedEmailBatch(batch: MessageBatch<unknown>, bindings: Bindings) {
  if (!hasValidWorkerConfiguration(bindings)) {
    throw new Error("Worker configuration is invalid");
  }
  await consumeEmailBatch(batch, bindings);
}

export default Object.assign(routes, { queue: consumeValidatedEmailBatch });
