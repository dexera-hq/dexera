import type { AppType } from "@dexera/api";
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
  type AdminWaitlistExportInput,
  type AdminWaitlistInput,
  type AdminWaitlistResponse,
  type DirectInvitationInput,
  type EmailNotQueuedResponse,
  type InvitationInspectionResponse,
  type WaitlistInput,
  type WaitlistResponse,
} from "@dexera/contracts";
import { hc } from "hono/client";
import type { ZodType } from "zod";

export const apiUrl = import.meta.env?.VITE_API_URL ?? "http://localhost:8787";

const client = hc<AppType>(apiUrl, { init: { credentials: "include" } });

function signalOptions(signal: AbortSignal | undefined) {
  return signal ? { init: { signal } } : undefined;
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

type CsvResponse = Pick<Response, "blob" | "headers" | "json" | "ok" | "status">;

async function unwrapCsv(responsePromise: Promise<CsvResponse>) {
  const response = await responsePromise;
  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError("request_failed", response.status);
    }
    const error = apiErrorSchema.safeParse(payload);
    throw new ApiError(error.success ? error.data.error : "request_failed", response.status);
  }
  if (!response.headers.get("content-type")?.startsWith("text/csv")) {
    throw new ApiError("request_failed", 502);
  }
  return response.blob();
}

export function isCommittedEmailError(cause: unknown): cause is ApiError & {
  committedEmailFailure: EmailNotQueuedResponse;
} {
  return cause instanceof ApiError && Boolean(cause.committedEmailFailure);
}

export const applicationApi = {
  getAccessConfig(signal?: AbortSignal): Promise<AccessConfigResponse> {
    return unwrapResponse(
      client.access.config.$get(undefined, signalOptions(signal)),
      accessConfigResponseSchema,
    );
  },
  getAccessSession(signal?: AbortSignal): Promise<AccessSessionResponse> {
    return unwrapResponse(
      client.access.me.$get(undefined, signalOptions(signal)),
      accessSessionResponseSchema,
    );
  },
  joinWaitlist(input: WaitlistInput): Promise<WaitlistResponse> {
    return unwrapResponse(client.waitlist.$post({ json: input }), waitlistResponseSchema);
  },
  inspectInvitation(token: string, signal?: AbortSignal): Promise<InvitationInspectionResponse> {
    return unwrapResponse(
      client.invitations.inspect.$post({ json: { token } }, signalOptions(signal)),
      invitationInspectionResponseSchema,
    );
  },
  getAdminWaitlist(
    query: AdminWaitlistInput,
    signal?: AbortSignal,
  ): Promise<AdminWaitlistResponse> {
    return unwrapResponse(
      client.admin.waitlist.$post({ json: query }, signalOptions(signal)),
      adminWaitlistResponseSchema,
    );
  },
  exportAdminWaitlist(query: AdminWaitlistExportInput, signal?: AbortSignal): Promise<Blob> {
    return unwrapCsv(client.admin.waitlist.export.$post({ json: query }, signalOptions(signal)));
  },
  createInvitation(input: DirectInvitationInput) {
    return unwrapResponse(
      client.admin.invitations.$post({ json: input }),
      invitationCreatedResponseSchema,
    );
  },
  inviteWaitlistEntry(id: string) {
    return unwrapResponse(
      client.admin.waitlist[":id"].invite.$post({ param: { id } }),
      invitationCreatedResponseSchema,
    );
  },
  rejectWaitlistEntry(id: string) {
    return unwrapResponse(
      client.admin.waitlist[":id"].reject.$post({ param: { id } }),
      successResponseSchema,
    );
  },
  reopenWaitlistEntry(id: string) {
    return unwrapResponse(
      client.admin.waitlist[":id"].reopen.$post({ param: { id } }),
      successResponseSchema,
    );
  },
  resendInvitation(id: string) {
    return unwrapResponse(
      client.admin.invitations[":id"].resend.$post({ param: { id } }),
      successResponseSchema,
    );
  },
  revokeInvitation(id: string) {
    return unwrapResponse(
      client.admin.invitations[":id"].revoke.$post({ param: { id } }),
      successResponseSchema,
    );
  },
  updateUserAccess(id: string, input: AccessUpdateInput) {
    return unwrapResponse(
      client.admin.users[":id"].access.$patch({ param: { id }, json: input }),
      successResponseSchema,
    );
  },
};
