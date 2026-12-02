import { getWalletPositions, type WalletHoldingsSnapshot } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stored positions, open orders and margin health across the person's linked wallets. */
export const GET = apiRoute({ event: "wallets_unavailable", domain: "wallets" }, (request) =>
  withSession(async (token) =>
    resultResponse<WalletHoldingsSnapshot>(
      await getWalletPositions(await apiTransport(), token, { signal: request.signal }),
    ),
  ),
);
