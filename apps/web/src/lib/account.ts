import type { Account, AvatarId } from "@dexera/api-client";
import { WEB_API } from "./web-api";

/**
 * The name shown for an account: its username, or for an account made before sign up asked for
 * one, its email address up to the @. Only the person themselves sees the address.
 */
export function displayName(account: Pick<Account, "email" | "username">): string {
  return account.username ?? (account.email.split("@")[0] || account.email);
}

/** Where a picture is served, for an avatar's `src`; nothing when there is no picture. */
export function avatarSrc(
  avatar: AvatarId | null | undefined,
): { src: string } | Record<never, never> {
  return avatar ? { src: WEB_API.avatarImage(avatar) } : {};
}

/** An account's name and picture as the user menu and Era's chat show them. */
export function accountPortrait(account: Pick<Account, "email" | "username" | "avatar">): {
  name: string;
  avatarSrc?: string;
} {
  const name = displayName(account);
  return account.avatar ? { name, avatarSrc: WEB_API.avatarImage(account.avatar) } : { name };
}
