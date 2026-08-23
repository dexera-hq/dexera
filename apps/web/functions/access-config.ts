import {
  accessConfigResponseSchema,
  REQUEST_ID_HEADER,
  type AccessConfigResponse,
} from "@dexera/contracts";

import { logPagesFailure } from "./observability";

type ServiceBinding = Pick<Fetcher, "fetch">;

export async function fetchAccessConfig(
  binding: ServiceBinding,
  requestId: string,
): Promise<AccessConfigResponse | null> {
  let response: Response;
  try {
    response = await binding.fetch("https://dexera-api/access/config", {
      headers: { [REQUEST_ID_HEADER]: requestId },
    });
  } catch (error) {
    logPagesFailure({
      event: "provider.failed",
      requestId,
      method: "GET",
      route: "/access/config",
      provider: "dexera-api",
      error,
    });
    return null;
  }

  if (!response.ok) {
    logPagesFailure({
      event: "provider.failed",
      requestId,
      method: "GET",
      route: "/access/config",
      status: response.status,
      provider: "dexera-api",
      errorClass: "ProviderResponseError",
    });
    return null;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    logPagesFailure({
      event: "provider.failed",
      requestId,
      method: "GET",
      route: "/access/config",
      status: response.status,
      provider: "dexera-api",
      error,
    });
    return null;
  }

  const result = accessConfigResponseSchema.safeParse(payload);
  if (!result.success) {
    logPagesFailure({
      event: "provider.failed",
      requestId,
      method: "GET",
      route: "/access/config",
      status: response.status,
      provider: "dexera-api",
      errorClass: "ResponseValidationError",
    });
    return null;
  }
  return result.data;
}
