import { NotificationPreferences } from "@/features/alerts/notification-preferences";
import { BlockedPeople } from "@/features/settings/blocked-people";
import { ProfileSettings } from "@/features/settings/profile-settings";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const dynamic = "force-dynamic";

export default async function SettingsRoute() {
  return (
    <>
      <ProfileSettings account={await requireAccount(ROUTES.settings)} />
      <NotificationPreferences />
      <BlockedPeople />
    </>
  );
}
