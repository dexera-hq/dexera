import {
  getWallets,
  isWalletLinkRequest,
  linkWallet,
  type Wallet,
  type WalletList,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The person's linked wallets. */
export const GET = apiRoute({ event: "wallets_unavailable", domain: "wallets" }, (request) =>
  withSession(async (token) =>
    resultResponse<WalletList>(
      await getWallets(await apiTransport(), token, { signal: request.signal }),
    ),
  ),
);

/** Links the wallet that signed its message. */
export const POST = apiRoute(
  { event: "wallet_link_unavailable", domain: "wallets", sameOrigin: true },
  (request) =>
    withJson(request, isWalletLinkRequest, (body) =>
      withSession(async (token) =>
        resultResponse<Wallet>(
          await linkWallet(await apiTransport(), token, body, { signal: request.signal }),
          201,
        ),
      ),
    ),
);
