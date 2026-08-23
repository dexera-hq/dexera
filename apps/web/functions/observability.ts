import { REQUEST_ID_HEADER, requestIdSchema } from "@dexera/contracts";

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

const ERROR_CLASS_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
const METHOD_PATTERN = /^[A-Z]{1,16}$/u;

function normalizeErrorClass(error: unknown) {
  const candidate =
    typeof error === "string" ? error : error instanceof Error ? error.name : "UnknownError";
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

  console.error({
    event: input.event,
    service: "web",
    requestId: input.requestId,
    ...(method && METHOD_PATTERN.test(method) ? { method } : {}),
    ...(input.route ? { route: input.route } : {}),
    ...(status ? { status } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
    errorClass: normalizeErrorClass(input.errorClass ?? input.error),
  });
}
