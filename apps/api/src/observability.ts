import type { EmailJobKind } from "@dexera/contracts";
import { z } from "zod";

export const logEvents = [
  "request.failed",
  "background.failed",
  "provider.failed",
  "email.queued",
  "email.delivered",
  "email.retrying",
  "email.exhausted",
  "email.rejected",
  "email.failed",
] as const;
export type LogEvent = (typeof logEvents)[number];

export const logProviders = [
  "resend",
  "turnstile",
  "google",
  "dexera-api",
  "cloudflare-queues",
  "cloudflare-d1",
] as const;
export type LogProvider = (typeof logProviders)[number];

type FailureLog = {
  event: LogEvent;
  requestId: string;
  method?: string | undefined;
  route?: string | undefined;
  status?: number | undefined;
  provider?: LogProvider | undefined;
  error?: unknown | undefined;
  errorClass?: string | undefined;
};

type EmailLog = {
  event: Extract<LogEvent, `email.${string}`>;
  requestId: string;
  jobId: string;
  kind?: EmailJobKind | undefined;
  attempt?: number | undefined;
  provider?: LogProvider | undefined;
  error?: unknown | undefined;
  errorClass?: string | undefined;
};

type FailureLogRecord = {
  event: LogEvent;
  service: "api";
  requestId: string;
  errorClass: string;
  method?: string;
  route?: string;
  status?: number;
  provider?: LogProvider;
};

type EmailLogRecord = {
  event: EmailLog["event"];
  service: "api";
  requestId: string;
  jobId: string;
  kind?: EmailJobKind;
  attempt?: number;
  provider?: LogProvider;
  errorClass?: string;
};

export type BackgroundTaskDetails = {
  provider?: LogProvider | undefined;
};

export type DeferTask = (promise: Promise<unknown>, details?: BackgroundTaskDetails) => void;

const ERROR_CLASS_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
const METHOD_PATTERN = /^[A-Z]{1,16}$/u;

export class ProviderError extends Error {
  readonly provider: LogProvider;

  constructor(provider: LogProvider, errorClass = "ProviderError") {
    super("Provider request failed");
    this.name = normalizeErrorClass(errorClass);
    this.provider = provider;
  }
}

export function normalizeErrorClass(cause: unknown) {
  const stringCause = z.string().safeParse(cause);
  const candidate = stringCause.success
    ? stringCause.data
    : cause instanceof Error
      ? cause.name
      : "UnknownError";
  return ERROR_CLASS_PATTERN.test(candidate) ? candidate : "UnknownError";
}

export function providerFromError(cause: unknown) {
  return cause instanceof ProviderError ? cause.provider : undefined;
}

export function logFailure(input: FailureLog) {
  const method = input.method?.toUpperCase();
  const status =
    Number.isInteger(input.status) && input.status! >= 100 && input.status! <= 599
      ? input.status
      : undefined;
  const errorClass = normalizeErrorClass(input.errorClass ?? input.error);

  const record: FailureLogRecord = {
    event: input.event,
    service: "api",
    requestId: input.requestId,
    errorClass,
  };
  if (method && METHOD_PATTERN.test(method)) record.method = method;
  if (input.route) record.route = input.route;
  if (status) record.status = status;
  if (input.provider) record.provider = input.provider;
  console.error(record);
}

export function logEmailEvent(input: EmailLog) {
  const attempt =
    Number.isInteger(input.attempt) && input.attempt! > 0 && input.attempt! <= 100
      ? input.attempt
      : undefined;
  const record: EmailLogRecord = {
    event: input.event,
    service: "api",
    requestId: input.requestId,
    jobId: input.jobId,
  };
  if (input.kind) record.kind = input.kind;
  if (attempt) record.attempt = attempt;
  if (input.provider) record.provider = input.provider;
  if (input.error || input.errorClass) {
    record.errorClass = normalizeErrorClass(input.errorClass ?? input.error);
  }
  if (input.event === "email.queued" || input.event === "email.delivered") console.info(record);
  else console.error(record);
}

export function observeBackgroundTask(
  promise: Promise<unknown>,
  input: Omit<FailureLog, "event" | "error">,
) {
  return promise.catch((cause) => {
    logFailure({
      ...input,
      event: "background.failed",
      provider: input.provider ?? providerFromError(cause),
      error: cause,
    });
  });
}
