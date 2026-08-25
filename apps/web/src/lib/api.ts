import {
  accessConfigResponseSchema,
  accessSessionResponseSchema,
  adminWaitlistResponseSchema,
  apiErrorSchema,
  emailNotQueuedResponseSchema,
  invitationCreatedResponseSchema,
  invitationInspectionResponseSchema,
  successResponseSchema,
  waitlistResponseSchema,
  type AccessConfigResponse,
  type AccessSessionResponse,
  type AccessUpdateInput,
  type AdminWaitlistInput,
  type AdminWaitlistResponse,
  type DirectInvitationInput,
  type EmailNotQueuedResponse,
  type InvitationInspectionResponse,
  type WaitlistInput,
  type WaitlistResponse,
} from "@dexera/contracts";
import type { ZodType } from "zod";

export const apiUrl = import.meta.env?.VITE_API_URL ?? "http://localhost:8787";

function requestUrl(path: string) {
  return new URL(path, apiUrl);
}

function get(path: string, signal?: AbortSignal) {
  const init: RequestInit = { credentials: "include", method: "GET" };
  if (signal) init.signal = signal;
  return fetch(requestUrl(path), init);
}

function send<TBody>(path: string, method: "PATCH" | "POST", body?: TBody, signal?: AbortSignal) {
  const init: RequestInit = { credentials: "include", method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json" };
  }
  if (signal) init.signal = signal;
  return fetch(requestUrl(path), init);
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly committedEmailFailure?: EmailNotQueuedResponse,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

type JsonResponse = Pick<Response, "json" | "ok" | "status">;

export async function unwrapResponse<T>(
  responsePromise: Promise<JsonResponse>,
  schema: ZodType<T>,
): Promise<T> {
  const response = await responsePromise;
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError("request_failed", response.ok ? 502 : response.status);
  }
  if (!response.ok) {
    const committedEmailFailure = emailNotQueuedResponseSchema.safeParse(payload);
    if (committedEmailFailure.success) {
      throw new ApiError(
        committedEmailFailure.data.error,
        response.status,
        committedEmailFailure.data,
      );
    }
    const error = apiErrorSchema.safeParse(payload);
    throw new ApiError(error.success ? error.data.error : "request_failed", response.status);
  }
  const result = schema.safeParse(payload);
  if (!result.success) throw new ApiError("request_failed", 502);
  return result.data;
}

export function isCommittedEmailError(cause: unknown): cause is ApiError & {
  committedEmailFailure: EmailNotQueuedResponse;
} {
  return cause instanceof ApiError && Boolean(cause.committedEmailFailure);
}

export const applicationApi = {
  getAccessConfig(signal?: AbortSignal): Promise<AccessConfigResponse> {
    return unwrapResponse(get("/access/config", signal), accessConfigResponseSchema);
  },
  getAccessSession(signal?: AbortSignal): Promise<AccessSessionResponse> {
    return unwrapResponse(get("/access/me", signal), accessSessionResponseSchema);
  },
  joinWaitlist(input: WaitlistInput): Promise<WaitlistResponse> {
    return unwrapResponse(send("/waitlist", "POST", input), waitlistResponseSchema);
  },
  inspectInvitation(token: string, signal?: AbortSignal): Promise<InvitationInspectionResponse> {
    return unwrapResponse(
      send("/invitations/inspect", "POST", { token }, signal),
      invitationInspectionResponseSchema,
    );
  },
  getAdminWaitlist(
    query: AdminWaitlistInput,
    signal?: AbortSignal,
  ): Promise<AdminWaitlistResponse> {
    return unwrapResponse(
      send("/admin/waitlist", "POST", query, signal),
      adminWaitlistResponseSchema,
    );
  },
  createInvitation(input: DirectInvitationInput) {
    return unwrapResponse(
      send("/admin/invitations", "POST", input),
      invitationCreatedResponseSchema,
    );
  },
  inviteWaitlistEntry(id: string) {
    return unwrapResponse(
      send(`/admin/waitlist/${encodeURIComponent(id)}/invite`, "POST"),
      invitationCreatedResponseSchema,
    );
  },
  rejectWaitlistEntry(id: string) {
    return unwrapResponse(
      send(`/admin/waitlist/${encodeURIComponent(id)}/reject`, "POST"),
      successResponseSchema,
    );
  },
  reopenWaitlistEntry(id: string) {
    return unwrapResponse(
      send(`/admin/waitlist/${encodeURIComponent(id)}/reopen`, "POST"),
      successResponseSchema,
    );
  },
  resendInvitation(id: string) {
    return unwrapResponse(
      send(`/admin/invitations/${encodeURIComponent(id)}/resend`, "POST"),
      successResponseSchema,
    );
  },
  revokeInvitation(id: string) {
    return unwrapResponse(
      send(`/admin/invitations/${encodeURIComponent(id)}/revoke`, "POST"),
      successResponseSchema,
    );
  },
  updateUserAccess(id: string, input: AccessUpdateInput) {
    return unwrapResponse(
      send(`/admin/users/${encodeURIComponent(id)}/access`, "PATCH", input),
      successResponseSchema,
    );
  },
};
