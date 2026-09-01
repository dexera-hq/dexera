import { beforeEach, describe, expect, it, vi } from "vitest";

import { adminWaitlistQueryOptions } from "../pages/admin-waitlist-query";
import { ApiError, applicationApi } from "./api";
import { createQueryClient } from "./query-client";

describe("admin application API", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("fails closed on invalid CSV export responses", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("not-json", { status: 500 }))
      .mockResolvedValueOnce(Response.json({ error: "forbidden" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }, { status: 500 }))
      .mockResolvedValueOnce(
        new Response("<html></html>", { headers: { "content-type": "text/html" } }),
      );

    await expect(applicationApi.exportAdminWaitlist({})).rejects.toEqual(
      new ApiError("request_failed", 500),
    );
    await expect(applicationApi.exportAdminWaitlist({})).rejects.toEqual(
      new ApiError("forbidden", 403),
    );
    await expect(applicationApi.exportAdminWaitlist({})).rejects.toEqual(
      new ApiError("request_failed", 500),
    );
    await expect(applicationApi.exportAdminWaitlist({})).rejects.toEqual(
      new ApiError("request_failed", 502),
    );
  });

  it("keeps waitlist email filters out of request URLs", async () => {
    const email = "private@example.com";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json({ items: [], counts: {}, total: 0, page: 1, pageSize: 25, pageCount: 0 }),
      );

    await applicationApi.getAdminWaitlist({ search: email, page: 1, pageSize: 25 });

    const [waitlistUrl, waitlistInit] = fetchMock.mock.calls[0]!;
    expect(String(waitlistUrl)).not.toContain(email);
    expect(waitlistInit).toEqual(
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ search: email, page: 1, pageSize: 25 }),
      }),
    );
  });

  it("runtime-validates every admin API operation", async () => {
    const invitation = {
      id: "invitation-id",
      email: "member@example.com",
      role: "member",
      locale: "en",
      expiresAt: "2026-09-01T00:00:00.000Z",
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === "/admin/waitlist") {
        return Response.json({
          items: [],
          counts: {},
          total: 0,
          page: 1,
          pageSize: 25,
          pageCount: 0,
        });
      }
      if (pathname === "/admin/waitlist/export") {
        return new Response('"email"\r\n', { headers: { "content-type": "text/csv" } });
      }
      if (pathname === "/admin/invitations" || pathname.endsWith("/invite")) {
        return Response.json({ success: true, invitation });
      }
      return Response.json({ success: true });
    });

    await expect(applicationApi.getAdminWaitlist({ page: 1, pageSize: 25 })).resolves.toMatchObject(
      { items: [] },
    );
    await expect(applicationApi.exportAdminWaitlist({})).resolves.toBeInstanceOf(Blob);
    await expect(
      applicationApi.createInvitation({ email: "member@example.com", locale: "en" }),
    ).resolves.toMatchObject({ invitation });
    await expect(applicationApi.inviteWaitlistEntry("waitlist-id")).resolves.toMatchObject({
      invitation,
    });
    await expect(applicationApi.rejectWaitlistEntry("waitlist-id")).resolves.toEqual({
      success: true,
    });
    await expect(applicationApi.reopenWaitlistEntry("waitlist-id")).resolves.toEqual({
      success: true,
    });
    await expect(applicationApi.resendInvitation("invitation-id")).resolves.toEqual({
      success: true,
    });
    await expect(applicationApi.revokeInvitation("invitation-id")).resolves.toEqual({
      success: true,
    });
    await expect(
      applicationApi.updateUserAccess("member-id", { status: "active" }),
    ).resolves.toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledTimes(9);
  });

  it("rejects malformed admin pages before they reach the query cache", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        items: [{ id: "incomplete" }],
        counts: {},
        total: 1,
        page: 1,
        pageSize: 25,
        pageCount: 1,
      }),
    );
    const queryClient = createQueryClient();
    const options = adminWaitlistQueryOptions({
      status: "all",
      search: "",
      page: 1,
      sort: { key: "createdAt", direction: "desc" },
    });

    await expect(queryClient.fetchQuery(options)).rejects.toEqual(
      new ApiError("request_failed", 502),
    );
    expect(queryClient.getQueryData(options.queryKey)).toBeUndefined();
  });
});
