import { createDatabase, type Database } from "@dexera/db";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";

type Variables = {
  db: Database;
};

export type Bindings = {
  DB: D1Database;
  STORAGE: R2Bucket;
  WEB_ORIGIN: string;
};

function isAllowedOrigin(origin: string, configuredOrigin: string) {
  return origin === configuredOrigin || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()
  .use(secureHeaders())
  .use(
    cors({
      origin: (origin, context) =>
        isAllowedOrigin(origin, context.env.WEB_ORIGIN) ? origin : context.env.WEB_ORIGIN,
    }),
  )
  .use(async (context, next) => {
    context.set("db", createDatabase(context.env.DB));
    await next();
  });

const routes = app.get("/health", (context) =>
  context.json(
    {
      status: "ok",
      service: "api",
    } as const,
    200,
  ),
);

routes.notFound((context) => context.json({ error: "Not found" }, 404));
routes.onError((_error, context) => context.json({ error: "Internal server error" }, 500));

export type AppType = typeof routes;

export default routes;
