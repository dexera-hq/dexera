import { turnstileResponseSchema } from "@dexera/contracts";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

type ProviderFailure = (failure: { errorClass: string; status?: number | undefined }) => void;

export async function verifyTurnstile({
  secret,
  token,
  remoteIp,
  onProviderFailure,
}: {
  secret: string;
  token: string | undefined;
  remoteIp: string | undefined;
  onProviderFailure?: ProviderFailure;
}) {
  if (!secret) {
    onProviderFailure?.({ errorClass: "ConfigurationError" });
    return false;
  }
  if (!token) return false;
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        remoteip: remoteIp,
        idempotency_key: crypto.randomUUID(),
      }),
    });
    if (!response.ok) {
      onProviderFailure?.({ errorClass: "ProviderResponseError", status: response.status });
      return false;
    }
    const result = turnstileResponseSchema.safeParse(await response.json());
    if (!result.success) {
      onProviderFailure?.({ errorClass: "ResponseValidationError", status: response.status });
      return false;
    }
    return result.data.success;
  } catch (error) {
    onProviderFailure?.({
      errorClass: error instanceof Error ? error.name : "UnknownError",
    });
    return false;
  }
}
