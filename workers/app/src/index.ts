import { DurableObject } from "cloudflare:workers";
import type {
  HealthEnvelope,
  MarketSnapshot,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import fixture from "../../../fixtures/ui/v1/fx-dashboard.json";
import {
  handleBatchValidationRequest,
  type ProviderBatchValidationInputProvider,
} from "./batch-validation";
import { handleCatalogRequest, type InstrumentCatalogProvider } from "./catalog";
import { D1IngestionStateReader } from "./d1-ingestion-state-reader";
import { apiError, json } from "./http";
import { handleIngestionStateRequest } from "./ingestion-state";
import type { IngestionStateReader } from "./ingestion-state-types";
import { localeRedirect } from "./locale";
import { createMarketJob, isEnvironment, isMarketJob } from "./market-job";
import type { ProviderBatchAdapter } from "./provider-batch";

export { negotiateLocale } from "./locale";
export { createMarketJob, isEnvironment, isMarketJob, type MarketJob } from "./market-job";
export {
  BatchPersistenceService,
  PersistenceError,
  type ImmutableObjectStore,
  type IngestionLedger,
  type PersistBatchRequest,
  type PersistBatchResult,
  type SourceRepresentationInput,
} from "./batch-persistence";
export { D1IngestionLedger, R2ImmutableObjectStore } from "./cloudflare-persistence";
export { D1IngestionStateReader } from "./d1-ingestion-state-reader";
// The Worker entrypoint may only export handlers, classes, and types: workerd rejects
// plain value exports such as string constants. Import INGESTION_STREAM_ID from
// ./ingestion-state directly.
export { handleIngestionStateRequest } from "./ingestion-state";
export {
  IngestionStateContractError,
  type IngestionStateReader,
  type StoredIngestionState,
} from "./ingestion-state-types";
export { InMemoryImmutableObjectStore, InMemoryIngestionLedger } from "./persistence-fakes";
export {
  ProviderBatchAdapterError,
  SyntheticFxProviderBatchAdapter,
  type ProviderBatchAdapter,
  type ProviderBatchAdapterErrorCode,
  type ProviderBatchNormalizationContext,
} from "./provider-batch";
export type Env = Cloudflare.Env;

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
  instrumentCatalog?: InstrumentCatalogProvider;
  providerBatchInput?: ProviderBatchValidationInputProvider;
  providerBatchAdapter?: ProviderBatchAdapter;
  ingestionState?: IngestionStateReader;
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

  if (url.pathname === "/api/v1/catalog" || url.pathname === "/api/v1/catalog/") {
    return handleCatalogRequest(request, env.CACHE_VERSION, requestId, services.instrumentCatalog);
  }

  if (url.pathname === "/api/v1/batch-validation" || url.pathname === "/api/v1/batch-validation/") {
    return handleBatchValidationRequest(
      request,
      requestId,
      services.providerBatchInput,
      services.providerBatchAdapter,
    );
  }

  if (url.pathname === "/api/v1/ingestion-state" || url.pathname === "/api/v1/ingestion-state/") {
    const database = hasMethod(env.DB, "prepare") ? env.DB : undefined;
    const reader =
      services.ingestionState ??
      (database === undefined ? undefined : new D1IngestionStateReader(database));
    return handleIngestionStateRequest(request, requestId, reader, services.now);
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
