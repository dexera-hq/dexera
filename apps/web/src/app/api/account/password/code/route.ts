import { requestPasswordCode } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";
import type { CodeSent } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Emails the signed-in account's own address a code that proves a password change. */
export const POST = apiRoute(
  { event: "account_password_code_unavailable", domain: "account", sameOrigin: true },
  () =>
    withSession(async (token) =>
      resultResponse<CodeSent>(await requestPasswordCode(await apiTransport(), token), 202),
    ),
);
