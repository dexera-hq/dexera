import { isWalletRename, renameWallet, unlinkWallet } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";
import { unknownWallet, type WalletContext, walletParam } from "@/lib/server/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PATCH = apiRoute<WalletContext>(
  { event: "wallet_rename_unavailable", domain: "wallets", sameOrigin: true },
  async (request, context) => {
    const wallet = await walletParam(context);
    if (!wallet) return unknownWallet();
    return withJson(request, isWalletRename, (body) =>
      withSession(async (token) =>
        emptyResponse(
          await renameWallet(await apiTransport(), token, wallet, body, {
            signal: request.signal,
          }),
        ),
      ),
    );
  },
);

/** Disconnects the wallet and deletes what was stored for it. */
export const DELETE = apiRoute<WalletContext>(
  { event: "wallet_unlink_unavailable", domain: "wallets", sameOrigin: true },
  async (request, context) => {
    const wallet = await walletParam(context);
    if (!wallet) return unknownWallet();
    return withSession(async (token) =>
      emptyResponse(
        await unlinkWallet(await apiTransport(), token, wallet, { signal: request.signal }),
      ),
    );
  },
);
