"use client";

import type { Account } from "@dexera/api-client";
import { NotificationSettings } from "@/features/alerts/notification-settings";
import { ProfileSettings } from "@/features/settings/profile-settings";

export function SettingsWithNotifications({
  account,
  passwordUpdated,
}: {
  account: Account;
  passwordUpdated: boolean;
}) {
  return (
    <ProfileSettings
      account={account}
      passwordUpdated={passwordUpdated}
      notifications={<NotificationSettings />}
    />
  );
}
