import type { PlatformRole, RoomRole } from "@dexera/api-client";
import { CrownIcon, UserIcon, UserShield01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

type Look = { name: string; icon: IconSvgElement };

/** What someone is on the platform, from the least. */
export const PLATFORM_ROLES: Record<PlatformRole, Look> = {
  member: { name: "Member", icon: UserIcon },
  moderator: { name: "Moderator", icon: UserShield01Icon },
  admin: { name: "Admin", icon: CrownIcon },
};

/** What someone is in a room. */
export const ROOM_ROLES: Record<RoomRole, Look> = {
  member: { name: "Member", icon: UserIcon },
  moderator: { name: "Moderator", icon: UserShield01Icon },
  owner: { name: "Owner", icon: CrownIcon },
};
