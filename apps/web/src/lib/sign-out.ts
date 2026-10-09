import { WEB_API } from "./web-api";

/** Ends the session through the web route. True once the cookie is cleared. */
export async function signOut(): Promise<boolean> {
  try {
    const response = await fetch(WEB_API.authSession, {
      method: "DELETE",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    // Reading the body finishes the exchange, so a navigation right after cannot abort it.
    await response.text();
    return response.status === 204;
  } catch {
    return false;
  }
}
