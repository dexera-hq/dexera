import type { Bindings } from "../src";

declare module "cloudflare:workers" {
  interface ProvidedEnv extends Bindings {
    TEST_MIGRATIONS: D1Migration[];
  }
}

declare global {
  namespace Cloudflare {
    interface Env extends Bindings {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

type D1Migration = {
  name: string;
  queries: string[];
};
