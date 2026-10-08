import type { components, operations, paths } from "./generated/openapi";
import {
  validateEmailCodeAccepted,
  validateEmailCodeRequest,
  validateErrorResponse,
  validateHealthResponse,
  validateSessionCreated,
  validateSessionRequest,
  validateSessionResponse,
  validateSessionToken,
} from "./generated/validators.js";

type Schemas = components["schemas"];
export type Account = Schemas["Account"];
export type HealthResponse = Schemas["HealthResponse"];
export type EmailCodeRequest = Schemas["EmailCodeRequest"];
export type EmailCodeAccepted = Schemas["EmailCodeAccepted"];
export type SessionRequest = Schemas["SessionRequest"];
export type SessionCreated = Schemas["SessionCreated"];
export type SessionResponse = Schemas["SessionResponse"];
export type SessionToken = Schemas["SessionToken"];
export type ApiErrorBody = Schemas["ErrorResponse"]["error"];
export type ApiErrorCode = ApiErrorBody["code"];

/** The API reads the visitor's IP address from this header for per-client rate limits. */
const CLIENT_HEADER = "x-dexera-client" satisfies keyof NonNullable<
  operations["request_code"]["parameters"]["header"]
>;

/**
 * How requests reach the Rust API: an HTTP origin locally, or a Cloudflare service
 * binding's `fetch` in production. `baseUrl` is then only used to build request URLs.
 */
export type ApiTransport = {
  baseUrl: string;
  fetch?: (input: Request) => Promise<Response>;
};

export type RequestOptions = { signal?: AbortSignal };

/** The API answered with a documented error. Its message is safe to show to people. */
export type ApiFailure = { ok: false; status: number; error: ApiErrorBody };
export type ApiResult<T> = { ok: true; status: number; data: T } | ApiFailure;

/** Transport failures and responses that do not match the contract. */
export class ApiUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ApiUnavailableError";
  }
}

type Guard<T> = (value: unknown) => value is T;

// Contract guards for values that cross a trust boundary outside this client.
export const isEmailCodeRequest: Guard<EmailCodeRequest> = validateEmailCodeRequest;
export const isSessionRequest: Guard<SessionRequest> = validateSessionRequest;
export const isSessionResponse: Guard<SessionResponse> = validateSessionResponse;
export const isSessionToken: Guard<SessionToken> = validateSessionToken;
export const isEmailCodeAccepted: Guard<EmailCodeAccepted> = validateEmailCodeAccepted;
export const isErrorResponse: Guard<{ error: ApiErrorBody }> = validateErrorResponse;

function parse<T>(guard: Guard<T>, value: unknown, name: string): T {
  if (!guard(value)) throw new ApiUnavailableError(`The API returned an invalid ${name}.`);
  return value;
}

export function parseHealthResponse(value: unknown): HealthResponse {
  return parse(validateHealthResponse, value, "health response");
}

type Method = "GET" | "POST" | "DELETE";

async function send(
  transport: ApiTransport,
  method: Method,
  path: keyof paths,
  {
    signal,
    headers = {},
    body,
  }: RequestOptions & { headers?: Record<string, string>; body?: unknown },
): Promise<Response> {
  const request = new Request(new URL(path, transport.baseUrl), {
    method,
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(10_000),
    headers: {
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    return await (transport.fetch ?? fetch)(request);
  } catch (error) {
    throw new ApiUnavailableError("The API could not be reached.", { cause: error });
  }
}

const bearer = (token: SessionToken) => ({ Authorization: `Bearer ${token}` });

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw new ApiUnavailableError("The API returned a body that is not JSON.", { cause: error });
  }
}

async function result<T>(
  response: Response,
  expected: number,
  guard: Guard<T>,
  name: string,
): Promise<ApiResult<T>> {
  const body = response.status === 204 ? undefined : await json(response);
  if (response.status === expected) {
    return { ok: true, status: response.status, data: parse(guard, body, name) };
  }
  if (isErrorResponse(body)) {
    return { ok: false, status: response.status, error: body.error };
  }
  throw new ApiUnavailableError(`The API request failed (${response.status}).`);
}

/** `/readyz` also checks configuration and the database; `/healthz` checks liveness only. */
export async function getHealth(
  transport: ApiTransport,
  { path = "/healthz", signal }: RequestOptions & { path?: "/healthz" | "/readyz" } = {},
): Promise<HealthResponse> {
  const response = await send(transport, "GET", path, {
    signal: signal ?? AbortSignal.timeout(3_000),
  });
  if (!response.ok) {
    throw new ApiUnavailableError(`API health request failed (${response.status}).`);
  }
  return parseHealthResponse(await json(response));
}

/** Emails a sign-in code. `client` is the visitor IP, used only for rate limiting. */
export async function requestEmailCode(
  transport: ApiTransport,
  { client, ...body }: EmailCodeRequest & { client?: string | undefined },
  options: RequestOptions = {},
): Promise<ApiResult<EmailCodeAccepted>> {
  const response = await send(transport, "POST", "/v1/auth/email-codes", {
    ...options,
    headers: client ? { [CLIENT_HEADER]: client } : {},
    body,
  });
  return result(response, 202, validateEmailCodeAccepted, "code response");
}

export async function createSession(
  transport: ApiTransport,
  body: SessionRequest,
  options: RequestOptions = {},
): Promise<ApiResult<SessionCreated>> {
  const response = await send(transport, "POST", "/v1/auth/session", { ...options, body });
  return result(response, 201, validateSessionCreated, "session response");
}

export async function getSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<SessionResponse>> {
  const response = await send(transport, "GET", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  return result(response, 200, validateSessionResponse, "session response");
}

export async function deleteSession(
  transport: ApiTransport,
  token: SessionToken,
  options: RequestOptions = {},
): Promise<ApiResult<undefined>> {
  const response = await send(transport, "DELETE", "/v1/auth/session", {
    ...options,
    headers: bearer(token),
  });
  const empty = (value: unknown): value is undefined => value === undefined;
  return result(response, 204, empty, "sign out response");
}
