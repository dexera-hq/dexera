import { type ApiTransport, ApiUnavailableError } from "@dexera/api-client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { headers } from "next/headers";

/** Host used to build request URLs for the service binding; it never leaves Cloudflare. */
const BINDING_ORIGIN = "https://dexera-api.internal";

/**
 * The visitor's address, which the API counts anonymous requests by. Cloudflare sets
 * `cf-connecting-ip` on every request and overwrites one a visitor sends; it is absent locally.
 * No other forwarding header is read, as visitors write those themselves.
 */
async function clientAddress(): Promise<string | undefined> {
  try {
    return (await headers()).get("cf-connecting-ip")?.trim() || undefined;
  } catch (error) {
    // Called outside a request, as unit tests do. Next's own signals pass through.
    if (error instanceof Error && error.message.includes("outside a request scope")) return;
    throw error;
  }
}

/**
 * Every call to the API goes through here, so every one carries the visitor's address.
 * Locally the runner sets DEXERA_API_ORIGIN to the wrangler dev API. On Cloudflare the
 * private API Worker is reached through the `API` service binding and has no public route.
 */
export async function apiTransport(): Promise<ApiTransport> {
  const origin = process.env.DEXERA_API_ORIGIN;
  const client = await clientAddress();
  if (origin) return { baseUrl: origin, client };
  let api: CloudflareEnv["API"];
  try {
    ({ API: api } = (await getCloudflareContext({ async: true })).env);
  } catch (error) {
    throw new ApiUnavailableError("The API transport is not configured.", { cause: error });
  }
  if (!api) throw new ApiUnavailableError("The API service binding is missing.");
  return { baseUrl: BINDING_ORIGIN, client, fetch: (request) => api.fetch(request) };
}
