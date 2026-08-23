import type { EmailJobKind } from "@dexera/contracts";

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

export function normalizeErrorClass(error: unknown) {
  const candidate =
    typeof error === "string" ? error : error instanceof Error ? error.name : "UnknownError";
  return ERROR_CLASS_PATTERN.test(candidate) ? candidate : "UnknownError";
}

export function providerFromError(error: unknown) {
  return error instanceof ProviderError ? error.provider : undefined;
}

export function logFailure(input: FailureLog) {
  const method = input.method?.toUpperCase();
  const status =
    Number.isInteger(input.status) && input.status! >= 100 && input.status! <= 599
      ? input.status
      : undefined;
  const errorClass = normalizeErrorClass(input.errorClass ?? input.error);

  console.error({
    event: input.event,
    service: "api",
    requestId: input.requestId,
    ...(method && METHOD_PATTERN.test(method) ? { method } : {}),
    ...(input.route ? { route: input.route } : {}),
    ...(status ? { status } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    errorClass,
  });
}

export function logEmailEvent(input: EmailLog) {
  const attempt =
    Number.isInteger(input.attempt) && input.attempt! > 0 && input.attempt! <= 100
      ? input.attempt
      : undefined;
  const record = {
    event: input.event,
    service: "api",
    requestId: input.requestId,
    jobId: input.jobId,
    ...(input.kind ? { kind: input.kind } : {}),
    ...(attempt ? { attempt } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.error || input.errorClass
      ? { errorClass: normalizeErrorClass(input.errorClass ?? input.error) }
      : {}),
  };
  if (input.event === "email.queued" || input.event === "email.delivered") console.info(record);
  else console.error(record);
}

export function observeBackgroundTask(
  promise: Promise<unknown>,
  input: Omit<FailureLog, "event" | "error">,
) {
  return promise.catch((error: unknown) => {
    logFailure({
      ...input,
      event: "background.failed",
      provider: input.provider ?? providerFromError(error),
      error,
    });
  });
}
