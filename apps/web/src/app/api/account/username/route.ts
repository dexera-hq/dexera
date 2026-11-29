import { type Account, changeUsername, isUsernameChange } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Changes the signed-in account's username. */
export const PUT = apiRoute(
  { event: "account_username_unavailable", domain: "account", sameOrigin: true },
  (request) =>
    withJson(request, isUsernameChange, (body) =>
      withSession(async (token) =>
        resultResponse<Account>(
          await changeUsername(await apiTransport(), token, body, { signal: request.signal }),
        ),
      ),
    ),
);
