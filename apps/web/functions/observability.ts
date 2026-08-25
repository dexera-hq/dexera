import { REQUEST_ID_HEADER, requestIdSchema } from "@dexera/contracts";
import { z } from "zod";

type PagesFailureLog = {
  event: "request.failed" | "provider.failed";
  requestId: string;
  method?: string | undefined;
  route?: string | undefined;
  status?: number | undefined;
  provider?: "dexera-api" | undefined;
  error?: unknown | undefined;
  errorClass?: string | undefined;
};

type PagesFailureLogRecord = {
  event: PagesFailureLog["event"];
  service: "web";
  requestId: string;
  errorClass: string;
  method?: string;
  route?: string;
  status?: number;
  provider?: "dexera-api";
};

const ERROR_CLASS_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
const METHOD_PATTERN = /^[A-Z]{1,16}$/u;

function normalizeErrorClass(cause: unknown) {
  const stringCause = z.string().safeParse(cause);
  const candidate = stringCause.success
    ? stringCause.data
    : cause instanceof Error
      ? cause.name
      : "UnknownError";
  return ERROR_CLASS_PATTERN.test(candidate) ? candidate : "UnknownError";
}

export function requestIdFor(request: Request) {
  const parsed = requestIdSchema.safeParse(request.headers.get(REQUEST_ID_HEADER));
  return parsed.success ? parsed.data : crypto.randomUUID();
}

export function withRequestId(response: Response, requestId: string) {
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

export function logPagesFailure(input: PagesFailureLog) {
  const method = input.method?.toUpperCase();
  const status =
    Number.isInteger(input.status) && input.status! >= 100 && input.status! <= 599
      ? input.status
      : undefined;

  const record: PagesFailureLogRecord = {
    event: input.event,
    service: "web",
    requestId: input.requestId,
    errorClass: normalizeErrorClass(input.errorClass ?? input.error),
  };
  if (method && METHOD_PATTERN.test(method)) record.method = method;
  if (input.route) record.route = input.route;
  if (status) record.status = status;
  if (input.provider) record.provider = input.provider;
  console.error(record);
}
