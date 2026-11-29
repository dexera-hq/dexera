import { PasswordSettings } from "@/features/settings/password-settings";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { passwordIsSet } from "@/lib/server/password";

export const dynamic = "force-dynamic";

export default async function SecurityRoute() {
  const account = await requireAccount(ROUTES.settingsSecurity);
  return <PasswordSettings email={account.email} isSet={await passwordIsSet()} />;
}
