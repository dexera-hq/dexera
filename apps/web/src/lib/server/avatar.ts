import { API_ERRORS, type AvatarId, isAvatarId } from "@dexera/api-client";
import { failureResponse } from "./responses";

/** The `[avatar]` segment of a picture route. */
export type AvatarContext = { params: Promise<{ avatar: string }> };

/** The picture a route names, or undefined when the segment is not a picture id. */
export async function avatarParam({ params }: AvatarContext): Promise<AvatarId | undefined> {
  const { avatar } = await params;
  return isAvatarId(avatar) ? avatar : undefined;
}

/** The API's answer for a picture that does not exist, for a segment that names none. */
export const unknownAvatar = () => failureResponse(API_ERRORS.unknown_avatar);
