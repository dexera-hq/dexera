import { isInstrumentId, isWalletId } from "@dexera/api-client";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Replay } from "@/features/replay/replay";
import { findMarket } from "@/lib/market-format";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { instrumentCatalog } from "@/lib/server/market";
import { servedReplaySpeed } from "@/lib/server/preferences";

export const metadata: Metadata = {
  title: "Market replay",
  robots: { index: false, follow: false },
};
export default async function ReplayPage({ searchParams }: PageProps<"/replay">) {
  await requireAccount(ROUTES.replay);
  const { instrument, start_ms, wallet, number } = await searchParams;
  if (
    typeof instrument !== "string" ||
    typeof start_ms !== "string" ||
    !/^\d{1,14}$/.test(start_ms) ||
    (wallet !== undefined && !isWalletId(wallet)) ||
    (number !== undefined && (typeof number !== "string" || !/^\d{1,10}$/.test(number))) ||
    (wallet === undefined) !== (number === undefined)
  )
    notFound();
  if (instrument.length > 64 || Number(start_ms) > Date.now() + 60000) notFound();
  const [catalog, initialSpeed] = await Promise.all([instrumentCatalog(), servedReplaySpeed()]);
  const market =
    catalog && isInstrumentId(instrument) ? findMarket(catalog, instrument) : undefined;
  const ref = wallet && number ? { walletId: wallet, tradeNumber: Number(number) } : undefined;
  return (
    <Replay
      instrument={instrument}
      market={market}
      start={Number(start_ms)}
      trade={ref}
      initialSpeed={initialSpeed}
    />
  );
}
