import { syncWallet, type WalletSync } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";
import { unknownWallet, type WalletContext, walletParam } from "@/lib/server/wallets";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Reads one step of the wallet's records from the venue. */
export const POST = apiRoute<WalletContext>(
  { event: "wallet_sync_unavailable", domain: "wallets", sameOrigin: true },
  async (request, context) => {
    const wallet = await walletParam(context);
    if (!wallet) return unknownWallet();
    return withSession(async (token) =>
      resultResponse<WalletSync>(
        await syncWallet(await apiTransport(), token, wallet, { signal: request.signal }),
      ),
    );
  },
);
