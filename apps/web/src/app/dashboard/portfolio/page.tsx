import { isWalletId } from "@dexera/api-client";
import type { Metadata } from "next";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { PortfolioWithWallets } from "./portfolio-with-wallets";

export const metadata: Metadata = { title: "Portfolio", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PortfolioRoute({ searchParams }: PageProps<"/dashboard/portfolio">) {
  await requireAccount(ROUTES.portfolio);
  const { wallet, trade } = await searchParams;
  const initialTrade =
    isWalletId(wallet) && typeof trade === "string" && /^\d{1,10}$/.test(trade)
      ? { wallet, number: Number(trade) }
      : undefined;
  return <PortfolioWithWallets initialTrade={initialTrade} />;
}
