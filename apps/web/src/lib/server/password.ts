import { getPasswordStatus } from "@dexera/api-client";
import { apiTransport } from "./api";
import { logEvent } from "./log";
import { sessionToken } from "./session";

/** Whether the signed-in account has a password, or null when the API cannot say. */
export async function passwordIsSet(): Promise<boolean | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    const result = await getPasswordStatus(await apiTransport(), token);
    if (result.ok) return result.data.set;
    logEvent("account_password_status_rejected", { status: result.status });
  } catch {
    logEvent("account_password_status_unavailable");
  }
  return null;
}
