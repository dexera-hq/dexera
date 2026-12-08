import type { Metadata } from "next";
import { IntelligencePage } from "@/features/intelligence/intelligence-page";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { servedIntelligenceView } from "@/lib/server/preferences";

export const metadata: Metadata = {
  title: "Intelligence",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function IntelligenceRoute() {
  await requireAccount(ROUTES.intelligence);
  return <IntelligencePage initialView={await servedIntelligenceView()} />;
}
