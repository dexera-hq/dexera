import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchAccessConfig } from "./access-config";

const REQUEST_ID = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";

afterEach(() => vi.restoreAllMocks());

function binding(response: Response) {
  return { fetch: vi.fn().mockResolvedValue(response) } as unknown as Pick<Fetcher, "fetch">;
}

describe("Pages access configuration", () => {
  it.each([true, false])("accepts a valid %s configuration", async (waitlistEnabled) => {
    const service = binding(Response.json({ waitlistEnabled }));

    await expect(fetchAccessConfig(service, REQUEST_ID)).resolves.toEqual({ waitlistEnabled });
    expect(service.fetch).toHaveBeenCalledWith("https://dexera-api/access/config", {
      headers: { "x-request-id": REQUEST_ID },
    });
  });

  it("fails closed for service errors and malformed payloads", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      fetchAccessConfig(binding(new Response(null, { status: 503 })), REQUEST_ID),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig(binding(new Response("not-json", { status: 200 })), REQUEST_ID),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig(binding(Response.json({ waitlistEnabled: "true" })), REQUEST_ID),
    ).resolves.toBeNull();
    await expect(
      fetchAccessConfig({ fetch: vi.fn().mockRejectedValue(new Error("unavailable")) }, REQUEST_ID),
    ).resolves.toBeNull();
  });
});
