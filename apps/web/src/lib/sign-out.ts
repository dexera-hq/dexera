import { WEB_API } from "./web-api";
import { webFetch } from "./web-client";

/** Ends the session through the web route. True once the cookie is cleared. */
export async function signOut(): Promise<boolean> {
  try {
    const response = await webFetch(WEB_API.authSession, { method: "DELETE" });
    // Reading the body finishes the exchange, so a navigation right after cannot abort it.
    await response.text();
    return response.status === 204;
  } catch {
    return false;
  }
}
