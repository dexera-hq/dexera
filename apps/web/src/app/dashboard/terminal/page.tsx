import type { Metadata } from "next";
import { cookies } from "next/headers";
import { accountPortrait } from "@/lib/account";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { instrumentCatalog } from "@/lib/server/market";
import { PANES, parsePane } from "@/lib/ui-preferences";
import { TerminalWithTools } from "./terminal-with-tools";

export const metadata: Metadata = {
  title: "Terminal",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);

export default async function TerminalRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const instrument = single(params.instrument);
  const interval = single(params.interval);
  const query = new URLSearchParams();
  if (instrument) query.set("instrument", instrument);
  if (interval) query.set("interval", interval);
  // The API authorizes the catalog itself, so it loads alongside the session check.
  const [account, catalog, store] = await Promise.all([
    requireAccount(`${ROUTES.terminal}${query.size ? `?${query}` : ""}`),
    instrumentCatalog(),
    cookies(),
  ]);
  return (
    <TerminalWithTools
      account={accountPortrait(account)}
      catalog={catalog}
      initialInstrument={instrument}
      initialInterval={interval}
      initialTools={parsePane("tools", store.get(PANES.tools.cookie)?.value)}
    />
  );
}
