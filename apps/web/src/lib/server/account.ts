import { getSession } from "@dexera/api-client";
import { cookies } from "next/headers";
import { apiTransport } from "./api";
import { SESSION_COOKIE, sessionToken } from "./session";

export type SignedInAccount = { email: string };

/** The signed-in account, or null when signed out, expired or the API is unreachable. */
export async function currentAccount(): Promise<SignedInAccount | null> {
  const token = sessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!token) return null;
  try {
    const result = await getSession(await apiTransport(), token);
    return result.ok ? { email: result.data.account.email } : null;
  } catch {
    console.error(JSON.stringify({ event: "auth_session_lookup_unavailable" }));
    return null;
  }
}
