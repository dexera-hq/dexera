import type { Database } from "@dexera/db";

import type { Auth, AuthBindings } from "./auth";
import type { EmailBindings } from "./email";
import type { DeferTask } from "./observability";

type RateLimitBinding = {
  limit(options: { key: string }): Promise<{ success: boolean }>;
};

export type Bindings = AuthBindings &
  EmailBindings & {
    STORAGE: R2Bucket;
    TURNSTILE_SECRET_KEY: string;
    WAITLIST_RATE_LIMIT: RateLimitBinding;
    AUTH_RATE_LIMIT: RateLimitBinding;
  };

export type AppEnv = {
  Bindings: Bindings;
  Variables: {
    db: Database;
    auth: Auth;
    defer: DeferTask;
    requestId: string;
  };
};
