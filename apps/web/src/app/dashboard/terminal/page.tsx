import type { Metadata } from "next";
import { Terminal } from "@/features/terminal/terminal";
import { requireAccount } from "@/lib/server/account";
import { instrumentCatalog } from "@/lib/server/market";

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
  const [account, catalog] = await Promise.all([
    requireAccount(`/dashboard/terminal${query.size ? `?${query}` : ""}`),
    instrumentCatalog(),
  ]);
  return (
    <Terminal
      account={{ name: account.email.split("@")[0] ?? account.email }}
      catalog={catalog}
      initialInstrument={instrument}
      initialInterval={interval}
    />
  );
}
