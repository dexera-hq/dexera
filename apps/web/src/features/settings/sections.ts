import {
  LockPasswordIcon,
  PreferenceHorizontalIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons";
import { ROUTES } from "@/lib/routes";

/** The settings sections, in order. Removing one here takes it out of the navigation. */
export const SECTIONS = [
  { href: ROUTES.settings, label: "Profile", icon: UserCircleIcon },
  { href: ROUTES.settingsSecurity, label: "Security", icon: LockPasswordIcon },
  { href: ROUTES.settingsPreferences, label: "Preferences", icon: PreferenceHorizontalIcon },
] as const;
