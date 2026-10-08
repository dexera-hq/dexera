import { isEmailCodeRequest, requestEmailCode } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { clientAddress, sameOriginRoute, withJson } from "@/lib/server/request";
import { failureResponse, json } from "@/lib/server/responses";
import type { CodeSent } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sends a sign-in code. The Rust API validates the address and enforces rate limits. */
export const POST = sameOriginRoute("auth_code_unavailable", (request) =>
  withJson(request, isEmailCodeRequest, async (body) => {
    const result = await requestEmailCode(await apiTransport(), {
      ...body,
      client: clientAddress(request),
    });
    return result.ok ? json<CodeSent>(result.data, 202) : failureResponse(result);
  }),
);
