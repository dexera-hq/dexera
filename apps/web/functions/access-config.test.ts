import { describe, expect, it, vi } from "vitest";

import { fetchAccessConfig } from "./access-config";

function binding(response: Response) {
  return { fetch: vi.fn().mockResolvedValue(response) } as unknown as Pick<Fetcher, "fetch">;
}

describe("Pages access configuration", () => {
  it.each([true, false])("accepts a valid %s configuration", async (waitlistEnabled) => {
    await expect(fetchAccessConfig(binding(Response.json({ waitlistEnabled })))).resolves.toEqual({
      waitlistEnabled,
    });
  });

  it("fails closed for service errors and malformed payloads", async () => {
    await expect(
      fetchAccessConfig(binding(new Response(null, { status: 503 }))),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig(binding(new Response("not-json", { status: 200 }))),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig(binding(Response.json({ waitlistEnabled: "true" }))),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig({ fetch: vi.fn().mockRejectedValue(new Error("unavailable")) }),
    ).resolves.toBeNull();
  });
});
