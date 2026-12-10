import {
  type Account,
  type AccountAvatar,
  AVATAR_TYPES,
  type AvatarType,
  type BlockList,
  isAccount,
  isAccountAvatar,
  isBlockList,
} from "@dexera/api-client";
import { type CodeSent, isCodeSent, isSignedIn, type SignedIn, WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { encode, type Picture } from "./picture";

export function changeUsername(username: string): Promise<Account> {
  return webJson(WEB_API.accountUsername, isAccount, { method: "PUT", json: { username } });
}

/** Emails the account's own address a code that proves a password change. */
export function requestPasswordCode(): Promise<CodeSent> {
  return webJson(WEB_API.accountPasswordCode, isCodeSent, { method: "POST", expect: 202 });
}

/** How a password change is proven: the current password, or an emailed code. */
export type PasswordProof =
  | { method: "current_password"; password: string }
  | { method: "email_code"; code: string };

/** Sets or changes the password. Every other session of the account ends. */
export function savePassword(proof: PasswordProof, password: string): Promise<SignedIn> {
  return webJson(WEB_API.accountPassword, isSignedIn, {
    method: "PUT",
    json: { proof, new_password: password },
    // Each try counts toward the limit: a refusal is shown, never sent again by itself.
    patient: false,
  });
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

/** The people the person blocked, newest first. */
export function fetchBlocks(signal?: AbortSignal): Promise<BlockList> {
  return webJson(WEB_API.chatBlocks, isBlockList, { signal });
}
