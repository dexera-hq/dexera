import {
  createWalletChallenge,
  isWalletChallengeRequest,
  type WalletChallenge,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Writes the message a wallet signs to prove its address. */
export const POST = apiRoute(
  { event: "wallet_challenge_unavailable", domain: "wallets", sameOrigin: true },
  (request) =>
    withJson(request, isWalletChallengeRequest, (body) =>
      withSession(async (token) =>
        resultResponse<WalletChallenge>(
          await createWalletChallenge(await apiTransport(), token, body, {
            signal: request.signal,
          }),
          201,
        ),
      ),
    ),
);
