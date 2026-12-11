import { redirect } from "next/navigation";
import { type AuthMode, authPageRedirect, safeNext, signInReason } from "@/lib/login";
import { sessionState } from "@/lib/server/account";
import { AuthPage } from "./auth-page";

export type AuthSearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Sign in and sign up, on the server, so a signed-in visitor never sees either: a valid session
 * goes straight to `next` or the dashboard, and a refused cookie is cleared once on the way.
 */
export async function authRoute(mode: AuthMode, params: Awaited<AuthSearchParams>) {
  const target = authPageRedirect(await sessionState(), params.next);
  if (target) redirect(target);
  return <AuthPage mode={mode} next={safeNext(params.next)} reason={signInReason(params.reason)} />;
}
