import { accessConfigResponseSchema } from "@dexera/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { adminWaitlistQueryOptions } from "../pages/admin-waitlist-query";
import { accessSessionQueryOptions } from "./access-queries";
import { ApiError, applicationApi, isCommittedEmailError, unwrapResponse } from "./api";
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

  it("preserves validated committed email publication failures", async () => {
    const failure = {
      error: "email_not_queued" as const,
      committed: true as const,
      resource: { kind: "invitation" as const, id: "invitation-id" },
    };
    const rejection = unwrapResponse(
      Promise.resolve(Response.json(failure, { status: 409 })),
      accessConfigResponseSchema,
    );

    await expect(rejection).rejects.toMatchObject({
      code: "email_not_queued",
      status: 409,
      committedEmailFailure: failure,
    });
    await rejection.catch((cause) => expect(isCommittedEmailError(cause)).toBe(true));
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

  it("keeps invitation tokens and email filters out of request URLs", async () => {
    const invitationToken = "sensitive-invitation-token";
    const email = "private@example.com";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ valid: false }))
      .mockResolvedValueOnce(
        Response.json({ items: [], counts: {}, total: 0, page: 1, pageSize: 25, pageCount: 0 }),
      );

    await applicationApi.inspectInvitation(invitationToken);
    await applicationApi.getAdminWaitlist({ search: email, page: 1, pageSize: 25 });

    const [inspectionUrl, inspectionInit] = fetchMock.mock.calls[0]!;
    const [waitlistUrl, waitlistInit] = fetchMock.mock.calls[1]!;
    expect(String(inspectionUrl)).not.toContain(invitationToken);
    expect(inspectionInit).toEqual(
      expect.objectContaining({ method: "POST", body: JSON.stringify({ token: invitationToken }) }),
    );
    expect(String(waitlistUrl)).not.toContain(email);
    expect(waitlistInit).toEqual(
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ search: email, page: 1, pageSize: 25 }),
      }),
    );
  });

  it("runtime-validates every application API operation", async () => {
    const invitation = {
      id: "invitation-id",
      email: "member@example.com",
      role: "member",
      locale: "en",
      expiresAt: "2026-09-01T00:00:00.000Z",
    };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === "/access/config") return Response.json({ waitlistEnabled: true });
      if (pathname === "/access/me") return Response.json({ session: null });
      if (pathname === "/waitlist") {
        return Response.json({ success: true, message: "waitlist_joined" });
      }
      if (pathname === "/invitations/inspect") return Response.json({ valid: false });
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

    await expect(applicationApi.getAccessConfig()).resolves.toEqual({ waitlistEnabled: true });
    await expect(applicationApi.getAccessSession()).resolves.toEqual({ session: null });
    await expect(
      applicationApi.joinWaitlist({
        email: "member@example.com",
        turnstileToken: "token",
        locale: "en",
      }),
    ).resolves.toMatchObject({ message: "waitlist_joined" });
    await expect(applicationApi.inspectInvitation("token")).resolves.toEqual({ valid: false });
    await expect(applicationApi.getAdminWaitlist({ page: 1, pageSize: 25 })).resolves.toMatchObject(
      {
        items: [],
      },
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
    expect(fetchMock).toHaveBeenCalledTimes(13);
    expect(isCommittedEmailError(new Error("failure"))).toBe(false);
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
