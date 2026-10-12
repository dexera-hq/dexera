import type { Metadata } from "next";
import { Portfolio } from "@/features/portfolio/portfolio";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const metadata: Metadata = { title: "Portfolio", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PortfolioRoute() {
  await requireAccount(ROUTES.portfolio);
  return <Portfolio />;
}
