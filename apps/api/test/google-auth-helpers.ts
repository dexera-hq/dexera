import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { z } from "zod";

import worker, { type Bindings } from "../src/index";
import { workerFetch } from "./helpers";

type WorkerFetch = (path: string, init?: RequestInit) => Promise<Response>;

export async function startGoogleFlow({
  fetcher = workerFetch,
  invitationToken,
  locale = "en",
  requestSignUp = false,
}: {
  fetcher?: WorkerFetch;
  invitationToken?: string;
  locale?: "en" | "fr";
  requestSignUp?: boolean;
} = {}) {
  const ipBytes = crypto.getRandomValues(new Uint8Array(2));
  const clientIp = `198.18.${ipBytes[0]}.${ipBytes[1]}`;
  const errorURL = new URL("http://localhost:5173/register");
  if (invitationToken) errorURL.searchParams.set("invite", invitationToken);
  const additionalData = invitationToken ? { locale, invitationToken } : { locale };
  const response = await fetcher("/api/auth/sign-in/social", {
    method: "POST",
    headers: {
      "cf-connecting-ip": clientIp,
      "content-type": "application/json",
      origin: "http://localhost:5173",
    },
    body: JSON.stringify({
      provider: "google",
      callbackURL: "http://localhost:5173/",
      errorCallbackURL: errorURL.href,
      requestSignUp,
      additionalData,
    }),
  });

  expect(response.status).toBe(200);
  const body = z.object({ url: z.url() }).parse(await response.json());
  const state = new URL(body.url).searchParams.get("state");
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  expect(state).toBeTruthy();
  expect(cookie).toBeTruthy();
  if (!state || !cookie) throw new Error("Google flow did not return state and cookie values");
  return { clientIp, cookie, state };
}

export function finishGoogleFlow(
  flow: { clientIp: string; cookie: string; state: string },
  fetcher = workerFetch,
) {
  return fetcher(
    `/api/auth/callback/google?code=test-google-code&state=${encodeURIComponent(flow.state)}`,
    {
      headers: { "cf-connecting-ip": flow.clientIp, cookie: flow.cookie },
      redirect: "manual",
    },
  );
}

export async function openRegistrationFetch(path: string, init?: RequestInit) {
  return worker.request(
    `http://example.com${path}`,
    init,
    { ...env, WAITLIST_ENABLED: "false" } satisfies Bindings,
    createExecutionContext(),
  );
}

export function googleUser(email: string, verified = true) {
  return {
    email,
    email_verified: verified,
    name: "Google User",
    sub: `google-${email}`,
  };
}
