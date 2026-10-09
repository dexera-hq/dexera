import { type ApiTransport, ApiUnavailableError } from "@dexera/api-client";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/** Host used to build request URLs for the service binding; it never leaves Cloudflare. */
const BINDING_ORIGIN = "https://dexera-api.internal";

/**
 * Locally the runner sets DEXERA_API_ORIGIN to the wrangler dev API. On Cloudflare the
 * private API Worker is reached through the `API` service binding and has no public route.
 */
export async function apiTransport(): Promise<ApiTransport> {
  const origin = process.env.DEXERA_API_ORIGIN;
  if (origin) return { baseUrl: origin };
  let api: CloudflareEnv["API"];
  try {
    ({ API: api } = (await getCloudflareContext({ async: true })).env);
  } catch (error) {
    throw new ApiUnavailableError("The API transport is not configured.", { cause: error });
  }
  if (!api) throw new ApiUnavailableError("The API service binding is missing.");
  return { baseUrl: BINDING_ORIGIN, fetch: (request) => api.fetch(request) };
}
