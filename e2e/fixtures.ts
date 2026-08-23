import { expect, test as base, type Page } from "@playwright/test";

import { apiOrigin, apiPort, webOrigin, webPort } from "./support/environment";
import { Records, testPassword } from "./support/records";

type Fixtures = { records: Records };

export const test = base.extend<Fixtures>({
  records: async ({ request }, use) => {
    const records = new Records(request);
    try {
      await use(records);
    } finally {
      await records.cleanup();
    }
  },
});

export { apiOrigin, apiPort, expect, testPassword, webOrigin, webPort };

export async function waitForTurnstile(page: Page) {
  const response = page.locator('input[name="cf-turnstile-response"]');
  await expect(response).toHaveValue(/.+/u, { timeout: 20_000 });
}
