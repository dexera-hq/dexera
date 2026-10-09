import { type Account, getSession } from "@dexera/api-client";
import { apiTransport } from "./api";
import { logEvent } from "./log";
import { sessionToken } from "./session";

/** The signed-in account, or null when signed out, expired or the API is unreachable. */
export async function currentAccount(): Promise<Account | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    const result = await getSession(await apiTransport(), token);
    return result.ok ? result.data.account : null;
  } catch {
    logEvent("auth_session_lookup_unavailable");
    return null;
  }
}
