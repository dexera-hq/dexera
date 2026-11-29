import { ProfileSettings } from "@/features/settings/profile-settings";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";

export const dynamic = "force-dynamic";

export default async function ProfileRoute() {
  return <ProfileSettings account={await requireAccount(ROUTES.settings)} />;
}
