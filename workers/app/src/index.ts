import { DurableObject } from "cloudflare:workers";
import type {
  ApiError,
  MarketJob as ContractMarketJob,
  Environment,
  HealthEnvelope,
  MarketSnapshot,
} from "../../../contracts/generated/typescript/contracts";
import {
  ENVIRONMENTS,
  MARKET_JOB_KINDS,
  SCHEMA_VERSION,
} from "../../../contracts/generated/typescript/contracts";
import {
  defaultLocale,
  isLocale,
  localeCookie,
  locales,
  localizePath,
  type Locale,
} from "@dexera/web/i18n/config";
import fixture from "../../../fixtures/ui/v1/fx-dashboard.json";

export type MarketJob = ContractMarketJob;
export type Env = Cloudflare.Env;

const MARKET_JOB_KEYS = new Set([
  "id",
  "schema_version",
  "kind",
  "scheduled_at",
  "correlation_id",
  "idempotency_key",
  "attempt",
  "environment",
  "expected_instruments",
  "algorithm_version",
  "payload",
  "payload_ref",
]);
const INSTRUMENT_PATTERN = /^[A-Z]{3}\/[A-Z]{3}$/;
const CANONICAL_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BINDING_NAMES = ["d1", "r2", "queue", "durable-object", "cache", "cron", "assets"];
const REQUIRED_BINDING_METHODS = [
  ["ASSETS", "fetch"],
  ["DB", "prepare"],
  ["RAW_DATA", "get"],
  ["MARKET_QUEUE", "send"],
  ["MARKET_COORDINATOR", "getByName"],
] as const;

type RequestBindings = Pick<Env, "ASSETS"> & Partial<Omit<Env, "ASSETS">>;

interface RequestServices {
  now?: () => Date;
  requestId?: () => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function hasMethod(value: unknown, method: string): boolean {
  return (
    ((typeof value === "object" && value !== null) || typeof value === "function") &&
    typeof (value as Record<string, unknown>)[method] === "function"
  );
}

function hasRequiredBindings(env: RequestBindings): boolean {
  return (
    REQUIRED_BINDING_METHODS.every(([binding, method]) => hasMethod(env[binding], method)) &&
    isNonEmptyString(env.CACHE_VERSION)
  );
}

function isRfc3339(value: unknown): value is string {
  return (
    typeof value === "string" &&
    CANONICAL_UTC_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

export function isEnvironment(value: unknown): value is Environment {
  return typeof value === "string" && ENVIRONMENTS.some((environment) => environment === value);
}

export function isMarketJob(value: unknown): value is MarketJob {
  if (!isRecord(value) || Object.keys(value).some((key) => !MARKET_JOB_KEYS.has(key))) {
    return false;
  }

  const instruments = value.expected_instruments;
  const hasPayload = Object.hasOwn(value, "payload");
  const hasPayloadReference = Object.hasOwn(value, "payload_ref");

  return (
    isNonEmptyString(value.id) &&
    value.schema_version === SCHEMA_VERSION &&
    typeof value.kind === "string" &&
    MARKET_JOB_KINDS.some((kind) => kind === value.kind) &&
    isRfc3339(value.scheduled_at) &&
    isNonEmptyString(value.correlation_id) &&
    isNonEmptyString(value.idempotency_key) &&
    typeof value.attempt === "number" &&
    Number.isInteger(value.attempt) &&
    value.attempt >= 1 &&
    isEnvironment(value.environment) &&
    Array.isArray(instruments) &&
    instruments.every(
      (instrument) => typeof instrument === "string" && INSTRUMENT_PATTERN.test(instrument),
    ) &&
    new Set(instruments).size === instruments.length &&
    isNonEmptyString(value.algorithm_version) &&
    !(hasPayload && hasPayloadReference) &&
    (!hasPayload || isRecord(value.payload)) &&
    (!hasPayloadReference || isNonEmptyString(value.payload_ref))
  );
}

function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify(data), { ...init, headers });
}

function apiError(
  code: string,
  message: string,
  status: number,
  requestId: string,
  headers?: HeadersInit,
): Response {
  const error: ApiError = {
    schema_version: SCHEMA_VERSION,
    code,
    message,
    request_id: requestId,
    details: {},
  };
  return json(error, { status, headers });
}

function readLocaleCookie(header: string | null): Locale | null {
  if (!header || header.length > 4096) {
    return null;
  }
  for (const part of header.split(";")) {
    const [name, ...valueParts] = part.trim().split("=");
    if (name !== localeCookie) {
      continue;
    }
    try {
      const value = decodeURIComponent(valueParts.join("="));
      return isLocale(value) ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

function matchAcceptedLocale(header: string | null): Locale | null {
  if (!header || header.length > 1024) {
    return null;
  }
  const ranges = header
    .split(",")
    .slice(0, 20)
    .map((part, index) => {
      const [rawRange, ...parameters] = part.trim().split(";");
      const range = rawRange?.trim() ?? "";
      if (!/^\*$|^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(range)) {
        return null;
      }
      let quality = 1;
      for (const parameter of parameters) {
        const match = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.exec(parameter.trim());
        if (!match?.[1]) {
          return null;
        }
        quality = Number.parseFloat(match[1]);
      }
      return { range, quality, index };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry.quality > 0)
    .sort((left, right) => right.quality - left.quality || left.index - right.index);

  for (const { range } of ranges) {
    if (range === "*") {
      continue;
    }
    const exact = locales.find((locale) => locale.toLowerCase() === range.toLowerCase());
    if (exact) {
      return exact;
    }
    const language = range.split("-")[0]?.toLowerCase();
    if (!language) {
      continue;
    }
    const regional = locales.find((locale) => locale.toLowerCase().startsWith(`${language}-`));
    if (regional) {
      return regional;
    }
  }
  return null;
}

export function negotiateLocale(request: Request): Locale {
  return (
    readLocaleCookie(request.headers.get("cookie")) ??
    matchAcceptedLocale(request.headers.get("accept-language")) ??
    defaultLocale
  );
}

function localeRedirect(request: Request): Response {
  const requestUrl = new URL(request.url);
  const location = new URL(localizePath(negotiateLocale(request), "/"), requestUrl);
  location.search = requestUrl.search;
  return new Response(null, {
    status: 307,
    headers: {
      location: location.toString(),
      "cache-control": "private, no-store",
      vary: "Cookie, Accept-Language",
      "x-content-type-options": "nosniff",
    },
  });
}

export function createMarketJob(scheduledAt: number, environment: Environment): MarketJob {
  if (!Number.isFinite(scheduledAt)) {
    throw new RangeError("scheduledAt must be a finite Unix timestamp");
  }

  const timestamp = new Date(scheduledAt).toISOString();
  const minute = timestamp.slice(0, 16);
  return {
    id: `market-job:${minute}`,
    schema_version: SCHEMA_VERSION,
    kind: "ingest_universe",
    scheduled_at: timestamp,
    correlation_id: `minute:${minute}`,
    idempotency_key: `ingest-universe:${minute}`,
    attempt: 1,
    environment,
    expected_instruments: [],
    algorithm_version: "foundation-v1",
  };
}

export function handleRequest(
  request: Request,
  env: RequestBindings,
  services: RequestServices = {},
): Response | Promise<Response> {
  const url = new URL(request.url);
  const requestId = services.requestId ?? (() => crypto.randomUUID());

  if (url.pathname === "/") {
    return localeRedirect(request);
  }

  if (url.pathname === "/api/v1/health") {
    if (request.method !== "GET") {
      return apiError(
        "method_not_allowed",
        "The health endpoint only accepts GET requests.",
        405,
        requestId(),
        { allow: "GET" },
      );
    }

    if (!isEnvironment(env.DEXERA_ENV) || !hasRequiredBindings(env)) {
      return apiError(
        "configuration_error",
        "The application runtime is not configured correctly.",
        500,
        requestId(),
      );
    }

    const generatedAt = (services.now ?? (() => new Date()))().toISOString();
    const envelope: HealthEnvelope = {
      id: `health:${env.DEXERA_ENV}`,
      schema_version: SCHEMA_VERSION,
      generated_at: generatedAt,
      data: {
        status: "ok",
        environment: env.DEXERA_ENV,
        bindings: [...BINDING_NAMES],
      },
    };
    return json(envelope);
  }

  if (url.pathname === "/api/v1/snapshot" || url.pathname === "/api/v1/snapshot/") {
    if (request.method !== "GET") {
      return apiError(
        "method_not_allowed",
        "The snapshot endpoint only accepts GET requests.",
        405,
        requestId(),
        { allow: "GET" },
      );
    }
    const snapshot: MarketSnapshot = fixture as unknown as MarketSnapshot;
    return json(snapshot);
  }

  if (url.pathname.startsWith("/api/")) {
    return apiError("not_found", "The private API route does not exist.", 404, requestId());
  }

  return env.ASSETS.fetch(request);
}

export class MarketCoordinator extends DurableObject {
  async fetch(): Promise<Response> {
    const updates = await this.ctx.storage.get("updates");
    if (
      updates !== undefined &&
      (typeof updates !== "number" || !Number.isSafeInteger(updates) || updates < 0)
    ) {
      return apiError(
        "storage_contract_violation",
        "The coordinator state is not valid.",
        500,
        crypto.randomUUID(),
      );
    }
    return json({ schema_version: SCHEMA_VERSION, state: "foundation", updates: updates ?? 0 });
  }
}

const worker: ExportedHandler<Env> = {
  fetch(request, env) {
    return handleRequest(request, env);
  },

  async scheduled(controller, env) {
    if (!isEnvironment(env.DEXERA_ENV)) {
      throw new Error("DEXERA_ENV does not match the Environment contract");
    }
    await env.MARKET_QUEUE.send(createMarketJob(controller.scheduledTime, env.DEXERA_ENV));
  },

  queue(batch) {
    for (const message of batch.messages) {
      if (isMarketJob(message.body)) {
        message.ack();
      } else {
        console.error("Rejected a queue message that does not match the MarketJob contract.");
        message.retry();
      }
    }
  },
};

export default worker;
