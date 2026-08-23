import { accessConfigResponseSchema } from "@dexera/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { adminWaitlistQueryOptions } from "../pages/admin-waitlist-query";
import { accessSessionQueryOptions } from "./access-queries";
import { ApiError, applicationApi, unwrapResponse } from "./api";
import { createQueryClient } from "./query-client";
import { queryKeys } from "./query-keys";

describe("application API", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("unwraps valid responses and preserves structured API errors", async () => {
    await expect(
      unwrapResponse(
        Promise.resolve(Response.json({ waitlistEnabled: true })),
        accessConfigResponseSchema,
      ),
    ).resolves.toEqual({ waitlistEnabled: true });

    const rejection = unwrapResponse(
      Promise.resolve(Response.json({ error: "forbidden" }, { status: 403 })),
      accessConfigResponseSchema,
    );
    await expect(rejection).rejects.toEqual(new ApiError("forbidden", 403));
  });

  it("normalizes malformed error and successful payloads", async () => {
    await expect(
      unwrapResponse(
        Promise.resolve(Response.json({ unexpected: true }, { status: 500 })),
        accessConfigResponseSchema,
      ),
    ).rejects.toEqual(new ApiError("request_failed", 500));
    await expect(
      unwrapResponse(
        Promise.resolve(Response.json({ waitlistEnabled: "true" })),
        accessConfigResponseSchema,
      ),
    ).rejects.toEqual(new ApiError("request_failed", 502));
    await expect(
      unwrapResponse(
        Promise.resolve(new Response("not-json", { status: 200 })),
        accessConfigResponseSchema,
      ),
    ).rejects.toEqual(new ApiError("request_failed", 502));
  });

  it("keeps credentials and propagates AbortSignal through Hono RPC", async () => {
    const controller = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ waitlistEnabled: true }));

    await applicationApi.getAccessConfig(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8787/access/config",
      expect.objectContaining({ credentials: "include", signal: controller.signal }),
    );
  });

  it("rejects malformed session data before it reaches the query cache", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ session: { user: { id: "incomplete" } } }),
    );
    const queryClient = createQueryClient();

    await expect(queryClient.fetchQuery(accessSessionQueryOptions())).rejects.toEqual(
      new ApiError("request_failed", 502),
    );
    expect(queryClient.getQueryData(queryKeys.access.session)).toBeUndefined();
  });

  it("rejects malformed admin pages before they reach the query cache", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ items: [{ id: "incomplete" }], counts: {}, nextCursor: null }),
    );
    const queryClient = createQueryClient();
    const options = adminWaitlistQueryOptions({ status: "all", search: "" });

    await expect(queryClient.fetchInfiniteQuery(options)).rejects.toEqual(
      new ApiError("request_failed", 502),
    );
    expect(queryClient.getQueryData(options.queryKey)).toBeUndefined();
  });
});
