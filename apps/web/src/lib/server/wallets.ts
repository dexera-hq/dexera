import { API_ERRORS, isWalletId, type WalletId } from "@dexera/api-client";
import { failureResponse } from "./responses";

/** The `[wallet]` segment of a wallet route. */
export type WalletContext = { params: Promise<{ wallet: string }> };

/** The wallet a route names; a malformed id names none, which the routes answer as the API would. */
export async function walletParam({ params }: WalletContext): Promise<WalletId | undefined> {
  const { wallet } = await params;
  return isWalletId(wallet) ? wallet : undefined;
}

export const unknownWallet = () => failureResponse(API_ERRORS.unknown_wallet);
