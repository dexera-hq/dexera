import { getAvatar } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type AvatarContext, avatarParam, unknownAvatar } from "@/lib/server/avatar";
import { apiRoute } from "@/lib/server/request";
import { failureResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * A profile picture for signed-in people, as the API serves it: only a PNG, JPEG or WebP type
 * the client checked, with the API's caching, `nosniff` and sandboxing headers.
 */
export const GET = apiRoute<AvatarContext>(
  { event: "avatar_image_unavailable", domain: "pictures" },
  async (request, context) => {
    const avatar = await avatarParam(context);
    if (!avatar) return unknownAvatar();
    return withSession(async (token) => {
      const result = await getAvatar(await apiTransport(), token, avatar, {
        signal: request.signal,
      });
      if (!result.ok) return failureResponse(result);
      const headers = new Headers(result.data.headers);
      headers.set("Content-Type", result.data.type);
      return new Response(result.data.bytes, { status: 200, headers });
    });
  },
);
