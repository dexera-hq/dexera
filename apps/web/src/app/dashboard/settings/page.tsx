import type { Metadata } from "next";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { SettingsWithNotifications } from "./settings-with-notifications";

export const metadata: Metadata = {
  title: "Settings",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function SettingsRoute({
  searchParams,
}: {
  searchParams: Promise<{ password?: string }>;
}) {
  const account = await requireAccount(ROUTES.settings);
  const { password } = await searchParams;
  return (
    <SettingsWithNotifications
      key={account.email}
      account={account}
      passwordUpdated={password === "updated"}
    />
  );
}
