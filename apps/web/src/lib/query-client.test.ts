import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestApplicationServices } from "@/test/application-services";

import { accessSessionQueryOptions } from "./access-queries";
import { ApiError } from "./api";
import { clearPrivateQueries, createQueryClient, refreshAccessSession } from "./query-client";
import { queryKeys } from "./query-keys";

const testServices = createTestApplicationServices();
const getAccessSessionMock = testServices.api.getAccessSession;

describe("query client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAccessSessionMock.mockResolvedValue({ session: null });
  });

  it("uses the agreed cache and retry defaults", () => {
    const defaults = createQueryClient().getDefaultOptions();
    expect(defaults.queries).toMatchObject({
      staleTime: 30_000,
      gcTime: 600_000,
      refetchOnMount: true,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    });
    expect(defaults.mutations?.retry).toBe(false);

    const retry = defaults.queries?.retry;
    if (!(retry instanceof Function)) throw new Error("Expected a query retry function");
    expect(retry(0, new Error("offline"))).toBe(true);
    expect(retry(1, new Error("offline"))).toBe(false);
    expect(retry(0, new ApiError("forbidden", 403))).toBe(false);
    expect(retry(0, new DOMException("aborted", "AbortError"))).toBe(false);
  });

  it("reuses fresh access data and explicitly refreshes it", async () => {
    const queryClient = createQueryClient();

    await queryClient.fetchQuery(accessSessionQueryOptions(testServices.api));
    await queryClient.fetchQuery(accessSessionQueryOptions(testServices.api));
    expect(getAccessSessionMock).toHaveBeenCalledOnce();

    await refreshAccessSession(queryClient, testServices.api);
    expect(getAccessSessionMock).toHaveBeenCalledTimes(2);
  });

  it("purges private data without removing public configuration", async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.access.config, { waitlistEnabled: true });
    queryClient.setQueryData(queryKeys.access.session, {
      session: { user: { id: "admin" } },
    });
    queryClient.setQueryData(queryKeys.admin.waitlist.filtered("all", "", 1, "createdAt", "desc"), {
      items: [],
    });

    await clearPrivateQueries(queryClient);

    expect(queryClient.getQueryData(queryKeys.access.config)).toEqual({ waitlistEnabled: true });
    expect(queryClient.getQueryData(queryKeys.access.session)).toEqual({ session: null });
    expect(queryClient.getQueriesData({ queryKey: queryKeys.admin.all })).toEqual([]);
  });
});
