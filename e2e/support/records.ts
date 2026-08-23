import type { APIRequestContext } from "@playwright/test";

import { FixtureRegistry } from "./fixture-registry";
import { UserRecords } from "./user-records";
import { WaitlistRecords } from "./waitlist-records";

export { testPassword } from "./record-types";

export class Records {
  readonly #registry = new FixtureRegistry();
  readonly waitlist = new WaitlistRecords(this.#registry);
  readonly users: UserRecords;

  constructor(request: APIRequestContext) {
    this.users = new UserRecords(request, this.#registry, this.waitlist);
  }

  email(label: string) {
    return this.#registry.email(label);
  }

  cleanup() {
    return this.#registry.cleanup();
  }
}
