import type { Metadata } from "next";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { PortfolioWithWallets } from "./portfolio-with-wallets";

export const metadata: Metadata = { title: "Portfolio", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PortfolioRoute() {
  await requireAccount(ROUTES.portfolio);
  return <PortfolioWithWallets />;
}
