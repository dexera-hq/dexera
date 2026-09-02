import { account, createDatabase, eq, session, user } from "@dexera/db";
import { hashPassword } from "better-auth/crypto";
import { Hono } from "hono";

import { createAuthForBindings } from "./auth";
import type { AppEnv } from "./env";
import productionWorker from "./index";

const DEV_LOGIN_PATH = "/__dev/login";
const DEV_USER_EMAIL = "admin@dev.usedexera.com";
const DEV_USER_ID = "dexera-local-dev-admin";
const DEV_USER_NAME = "Dexera Dev Admin";
const DEV_PASSWORD = "dexera-local-development-only-password";
const CREDENTIAL_ISSUER = "local:credential";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDevelopmentUrl(value: string) {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

async function ensureDevelopmentAdmin(env: AppEnv["Bindings"]) {
  const db = createDatabase(env.DB);
  const now = new Date();
  const password = await hashPassword(DEV_PASSWORD);

  await db
    .insert(user)
    .values({
      id: DEV_USER_ID,
      name: DEV_USER_NAME,
      email: DEV_USER_EMAIL,
      emailVerified: true,
      role: "admin",
      accessStatus: "active",
      locale: "en",
    })
    .onConflictDoUpdate({
      target: user.email,
      set: {
        name: DEV_USER_NAME,
        emailVerified: true,
        role: "admin",
        accessStatus: "active",
        locale: "en",
        updatedAt: now,
      },
    });

  const developmentUser = await db.query.user.findFirst({
    columns: { id: true },
    where: eq(user.email, DEV_USER_EMAIL),
  });
  if (!developmentUser) throw new Error("Development user was not persisted");

  await db
    .insert(account)
    .values({
      id: `${developmentUser.id}-credential`,
      issuer: CREDENTIAL_ISSUER,
      accountId: developmentUser.id,
      providerId: "credential",
      userId: developmentUser.id,
      password,
    })
    .onConflictDoUpdate({
      target: [account.issuer, account.accountId],
      set: {
        providerId: "credential",
        userId: developmentUser.id,
        password,
        updatedAt: now,
      },
    });

  await db.delete(session).where(eq(session.userId, developmentUser.id));
}

async function createDevelopmentSession(request: Request, env: AppEnv["Bindings"]) {
  await ensureDevelopmentAdmin(env);

  const redirectUrl = new URL("/en/app", env.WEB_ORIGIN).toString();
  const headers = new Headers(request.headers);
  headers.set("host", new URL(env.BETTER_AUTH_URL).host);
  headers.set("origin", env.WEB_ORIGIN);
  headers.set("cf-connecting-ip", "127.0.0.1");

  const { auth } = createAuthForBindings(
    env,
    (promise) => void promise,
    () => undefined,
  );
  const signInResponse = await auth.api.signInEmail({
    body: {
      email: DEV_USER_EMAIL,
      password: DEV_PASSWORD,
      rememberMe: true,
      callbackURL: redirectUrl,
    },
    headers,
    asResponse: true,
  });
  const cookie = signInResponse.headers.get("set-cookie");
  if (!signInResponse.ok || !cookie) throw new Error("Development session was not created");

  return new Response(null, {
    status: 302,
    headers: {
      "cache-control": "no-store",
      location: redirectUrl,
      "referrer-policy": "no-referrer",
      "set-cookie": cookie,
    },
  });
}

const devWorker = new Hono<AppEnv>()
  .all(DEV_LOGIN_PATH, async (context) => {
    if (context.req.method !== "GET") {
      return context.json({ error: "method_not_allowed" } as const, 405, { Allow: "GET" });
    }
    if (
      !isLocalDevelopmentUrl(context.req.url) ||
      !isLocalDevelopmentUrl(context.env.BETTER_AUTH_URL) ||
      !isLocalDevelopmentUrl(context.env.WEB_ORIGIN)
    ) {
      return context.json({ error: "not_found" } as const, 404);
    }

    try {
      return await createDevelopmentSession(context.req.raw, context.env);
    } catch {
      return context.json({ error: "development_login_failed" } as const, 500);
    }
  })
  .route("/", productionWorker);

export default Object.assign(devWorker, { queue: productionWorker.queue });
