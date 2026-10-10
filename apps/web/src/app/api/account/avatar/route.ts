import {
  type AccountAvatar,
  API_LIMITS,
  deleteAvatar,
  isAvatarUpload,
  uploadAvatar,
} from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { failureResponse, noStore, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sets the account's profile picture; the API checks its type and size. */
export const PUT = apiRoute(
  { event: "avatar_unavailable", domain: "pictures", sameOrigin: true },
  (request) =>
    withJson(
      request,
      isAvatarUpload,
      (body) =>
        withSession(async (token) =>
          resultResponse<AccountAvatar>(
            await uploadAvatar(await apiTransport(), token, body, { signal: request.signal }),
          ),
        ),
      API_LIMITS.avatar_body_bytes,
    ),
);

/** Removes the account's profile picture. */
export const DELETE = apiRoute(
  { event: "avatar_unavailable", domain: "pictures", sameOrigin: true },
  (request) =>
    withSession(async (token) => {
      const result = await deleteAvatar(await apiTransport(), token, { signal: request.signal });
      if (!result.ok) return failureResponse(result);
      return new NextResponse(null, { status: 204, headers: noStore });
    }),
);
