// Runtime and binding declarations for wrangler/wrangler.jsonc.
import type * as WorkerModule from "./src/index";

declare global {
  namespace Cloudflare {
    interface Env {
      ASSETS: Fetcher;
      DB: D1Database;
      RAW_DATA: R2Bucket;
      MARKET_QUEUE: Queue<WorkerModule.MarketJob>;
      MARKET_COORDINATOR: DurableObjectNamespace<WorkerModule.MarketCoordinator>;
      DEXERA_ENV: string;
      CACHE_VERSION: string;
    }

    interface GlobalProps {
      mainModule: typeof WorkerModule;
      durableNamespaces: "MarketCoordinator";
    }
  }
}

export {};
