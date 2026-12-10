import { PASSWORDS_ENABLED } from "@dexera/api-client";
import { NotificationPreferences } from "@/features/alerts/notification-preferences";
import { BlockedPeople } from "@/features/settings/blocked-people";
import { PasswordSettings } from "@/features/settings/password-settings";
import { ProfileSettings } from "@/features/settings/profile-settings";
import { WalletSettings } from "@/features/wallets/wallet-settings";
import { ROUTES } from "@/lib/routes";
import { requireAccount } from "@/lib/server/account";
import { passwordIsSet } from "@/lib/server/password";

export const dynamic = "force-dynamic";

export default async function SettingsRoute() {
  const account = await requireAccount(ROUTES.settings);
  return (
    <>
      <ProfileSettings account={account} />
      {PASSWORDS_ENABLED && (
        <PasswordSettings
          email={account.email}
          login={account.username ?? account.email}
          isSet={await passwordIsSet()}
        />
      )}
      <WalletSettings />
      <NotificationPreferences />
      <BlockedPeople />
    </>
  );
}
