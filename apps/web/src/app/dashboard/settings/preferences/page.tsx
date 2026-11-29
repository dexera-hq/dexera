import { NotificationPreferences } from "@/features/alerts/notification-preferences";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const dynamic = "force-dynamic";

export default async function PreferencesRoute() {
  await requireAccount(ROUTES.settingsPreferences);
  return <NotificationPreferences />;
}
