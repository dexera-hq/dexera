import { accessConfigResponseSchema } from "@dexera/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

  it("keeps invitation tokens out of request URLs", async () => {
    const invitationToken = "sensitive-invitation-token";
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ valid: false }));

    await applicationApi.inspectInvitation(invitationToken);

    const [inspectionUrl, inspectionInit] = fetchMock.mock.calls[0]!;
    expect(String(inspectionUrl)).not.toContain(invitationToken);
    expect(inspectionInit).toEqual(
      expect.objectContaining({ method: "POST", body: JSON.stringify({ token: invitationToken }) }),
    );
  });

  it("runtime-validates public application API operations", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname === "/access/config") return Response.json({ waitlistEnabled: true });
      if (pathname === "/access/me") return Response.json({ session: null });
      if (pathname === "/waitlist") {
        return Response.json({ success: true, message: "waitlist_joined" });
      }
      return Response.json({ valid: false });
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
    expect(fetchMock).toHaveBeenCalledTimes(4);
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
});
