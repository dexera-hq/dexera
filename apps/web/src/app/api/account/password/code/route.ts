import { type EmailCodeAccepted, requestPasswordCode } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, clientAddress } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Emails the signed-in account a code that can prove a password change. */
export const POST = apiRoute(
  { event: "account_password_code_unavailable", domain: "account", sameOrigin: true },
  (request) =>
    withSession(async (token) =>
      resultResponse<EmailCodeAccepted>(
        await requestPasswordCode(await apiTransport(), token, clientAddress(request)),
        202,
      ),
    ),
);
