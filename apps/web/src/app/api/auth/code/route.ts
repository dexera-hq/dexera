import { isEmailCodeRequest, requestEmailCode } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, clientAddress, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import type { CodeSent } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sends a sign-in code. The Rust API validates the address and enforces rate limits. */
export const POST = apiRoute(
  { event: "auth_code_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isEmailCodeRequest, async (body) => {
      const result = await requestEmailCode(await apiTransport(), {
        ...body,
        client: clientAddress(request),
      });
      return resultResponse<CodeSent>(result, 202);
    }),
);
