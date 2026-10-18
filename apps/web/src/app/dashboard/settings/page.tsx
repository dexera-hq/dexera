import type { Metadata } from "next";
import { ProfileSettings } from "@/features/settings/profile-settings";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const metadata: Metadata = {
  title: "Profile settings",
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
    <ProfileSettings
      key={account.email}
      account={account}
      passwordUpdated={password === "updated"}
    />
  );
}
