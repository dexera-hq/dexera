import { API_LIMITS, AVATAR_TYPES, type AvatarType } from "@dexera/api-client";

const MEGABYTE = 1024 * 1024;
/** Larger files are refused before the browser decodes them. */
export const MAX_SOURCE_BYTES = 10 * MEGABYTE;
const MEGAPIXEL = 1_000_000;
const MAX_SOURCE_PIXELS = 50 * MEGAPIXEL;
/** Enough for the largest avatar shown, at double density. */
const EDGE = 256;

/** Each type's name for people. A type the contract adds must be named here to compile. */
const TYPE_NAMES: Record<AvatarType, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
};
const TYPES = new Intl.ListFormat("en-GB", { type: "disjunction" }).format(
  AVATAR_TYPES.map((type) => TYPE_NAMES[type]),
);

/** A picture as the API takes it: base64, with the type it really is. */
export type Picture = { type: AvatarType; image: string };

/** A picture as an image's `src`, before or without the server. */
export const inlineSrc = ({ type, image }: Picture) => `data:${type};base64,${image}`;

/** A picture that cannot be used; its message is for people. */
export class PictureProblem extends Error {}

/** The centered square of an image, as drawn onto the avatar. */
export function centerSquare(width: number, height: number) {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/** Why a file cannot become a picture, before reading it. */
export function fileProblem(file: Pick<File, "type" | "size">): string | undefined {
  if (!AVATAR_TYPES.some((type) => type === file.type)) return `Choose a ${TYPES} image.`;
  if (file.size > MAX_SOURCE_BYTES)
    return `Choose an image up to ${MAX_SOURCE_BYTES / MEGABYTE} MB.`;
  return undefined;
}

/**
 * The file cropped to its center, scaled down and encoded within the API's limit.
 * Redrawing also drops what the file carried besides the image, such as where it was taken.
 */
export async function preparePicture(file: File): Promise<Picture> {
  const problem = fileProblem(file);
  if (problem) throw new PictureProblem(problem);
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new PictureProblem("That image couldn't be opened. Choose another one.");
  }
  try {
    if (image.width * image.height > MAX_SOURCE_PIXELS) {
      throw new PictureProblem(
        `Choose an image of at most ${MAX_SOURCE_PIXELS / MEGAPIXEL} megapixels.`,
      );
    }
    const { x, y, size } = centerSquare(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(EDGE, size);
    const context = canvas.getContext("2d");
    if (!context) throw new PictureProblem("Your browser couldn't prepare that image.");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, x, y, size, size, 0, 0, canvas.width, canvas.height);
    // Browsers that cannot encode WebP answer with PNG, so each result is checked by size; JPEG,
    // which every browser encodes, loses transparency and comes last.
    for (const [type, quality] of [
      ["image/webp", 0.9],
      ["image/png", undefined],
      ["image/webp", 0.6],
      ["image/jpeg", 0.8],
      ["image/jpeg", 0.5],
    ] as const) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
      const made = AVATAR_TYPES.find((item) => item === blob?.type);
      if (blob && made && blob.size <= API_LIMITS.avatar_bytes) return await encode(blob, made);
    }
    throw new PictureProblem("That image is too detailed. Choose a simpler one.");
  } finally {
    image.close();
  }
}

export async function encode(blob: Blob, type: AvatarType): Promise<Picture> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { type, image: btoa(binary) };
}
