import { API_LIMITS, AVATAR_TYPES } from "@dexera/api-client";

/** Larger files are refused before the browser decodes them. */
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 50_000_000;
/** Enough for the largest avatar shown, at double density. */
const EDGE = 256;

/** A picture that cannot be used; its message is for people. */
export class PictureProblem extends Error {}

/** The centered square of an image, as drawn onto the avatar. */
export function centerSquare(width: number, height: number) {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/** Why a file cannot become a picture, before reading it. */
export function fileProblem(file: Pick<File, "type" | "size">): string | undefined {
  if (!AVATAR_TYPES.some((type) => type === file.type)) return "Choose a PNG, JPEG or WebP image.";
  if (file.size > MAX_SOURCE_BYTES) return "Choose an image up to 10 MB.";
  return undefined;
}

/**
 * The file cropped to its center, scaled down and encoded within the API's limit, as base64.
 * Redrawing also drops what the file carried besides the image, such as where it was taken.
 */
export async function preparePicture(file: File): Promise<string> {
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
      throw new PictureProblem("Choose an image with fewer than 50 megapixels.");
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
      if (blob && blob.size <= API_LIMITS.avatar_bytes) return await base64(blob);
    }
    throw new PictureProblem("That image is too detailed. Choose a simpler one.");
  } finally {
    image.close();
  }
}

export async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
