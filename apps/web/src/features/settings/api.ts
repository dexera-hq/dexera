import {
  type Account,
  type AccountAvatar,
  AVATAR_TYPES,
  type AvatarType,
  isAccount,
  isAccountAvatar,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { encode, type Picture } from "./picture";

export function changeUsername(username: string): Promise<Account> {
  return webJson(WEB_API.accountUsername, isAccount, { method: "PUT", json: { username } });
}

export function savePicture({ image }: Picture): Promise<AccountAvatar> {
  return webJson(WEB_API.accountAvatar, isAccountAvatar, { method: "PUT", json: { image } });
}

export function removePicture(): Promise<void> {
  return webEmpty(WEB_API.accountAvatar, { method: "DELETE" });
}

/** The bytes of a picture that is shown, so a removal can be undone; null when unreadable. */
export async function fetchPicture(src: string): Promise<Picture | null> {
  try {
    const response = await fetch(src);
    const blob = await response.blob();
    const type = AVATAR_TYPES.find((item): item is AvatarType => item === blob.type);
    return response.ok && type ? await encode(blob, type) : null;
  } catch {
    return null;
  }
}
