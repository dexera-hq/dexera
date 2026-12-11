import { type Account, getSession } from "@dexera/api-client";
import { redirect } from "next/navigation";
import { cache } from "react";
import { signInHref } from "@/lib/login";
import { apiTransport } from "./api";
import { logEvent } from "./log";
import { sessionToken } from "./session";

/**
 * Who the request belongs to. `unavailable` means the API could not answer, which says nothing
 * about the session: it must not be treated as signed out. `stale` marks a signed-out request
 * whose cookie held a token the API refused (expired, revoked or signed out elsewhere).
 */
export type SessionState =
  | { kind: "signed-in"; account: Account }
  | { kind: "signed-out"; stale: boolean }
  | { kind: "unavailable" };

/** Looks the session up once per request, however many layouts and pages ask. */
export const sessionState = cache(async (): Promise<SessionState> => {
  const token = await sessionToken();
  if (!token) return { kind: "signed-out", stale: false };
  try {
    const result = await getSession(await apiTransport(), token);
    if (result.ok) return { kind: "signed-in", account: result.data.account };
    if (result.status === 401) return { kind: "signed-out", stale: true };
    logEvent("auth_session_lookup_rejected", { status: result.status });
  } catch {
    logEvent("auth_session_lookup_unavailable");
  }
  return { kind: "unavailable" };
});

/** Thrown when the API cannot confirm a session; the dashboard shows it as an outage. */
export class SessionUnavailableError extends Error {
  constructor() {
    super("The session could not be checked.");
    this.name = "SessionUnavailableError";
  }
}

/**
 * The signed-in account, or a redirect to sign in that returns to `next` afterwards. Every
 * dashboard page and its layout call this on the server; a signed-out visitor never renders
 * the page. When the API cannot answer, it throws instead of signing the person out.
 */
export async function requireAccount(next: string): Promise<Account> {
  const state = await sessionState();
  if (state.kind === "signed-out") redirect(signInHref(state, next));
  if (state.kind === "unavailable") throw new SessionUnavailableError();
  return state.account;
}
