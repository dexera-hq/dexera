import { API_LIMITS, AVATAR_TYPES } from "@dexera/api-client";

/** Bound the source before decoding; the stored result still uses the API's smaller bound. */
export const MAX_PHOTO_INPUT_BYTES = 10 * 1024 * 1024;
export const PHOTO_HELP =
  "PNG, JPEG or WebP, up to 10 MiB. Large photos are resized automatically.";
const MAX_DIMENSION = 8192;
const MAX_PIXELS = 32 * 1024 * 1024;
const OUTPUT_EDGE = 256;

/** Rasterize at a small bounded size; stripping source metadata also keeps it out of uploads. */
export async function picture(file: File): Promise<string> {
  if (
    !AVATAR_TYPES.some((type) => type === file.type) ||
    file.size === 0 ||
    file.size > MAX_PHOTO_INPUT_BYTES
  ) {
    throw new Error(PHOTO_HELP);
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error("This image could not be opened. Choose another PNG, JPEG or WebP image.");
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (
      !width ||
      !height ||
      width > MAX_DIMENSION ||
      height > MAX_DIMENSION ||
      width * height > MAX_PIXELS
    ) {
      throw new Error(
        "This image has too many pixels. Choose a photo up to 8192 pixels per side and 32 megapixels.",
      );
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, OUTPUT_EDGE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Your browser could not prepare this photo. Try another browser.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Try lossless PNG first, preserving transparency. WebP provides a bounded fallback.
    for (const [type, quality] of [
      ["image/png", 1],
      ["image/webp", 0.85],
      ["image/webp", 0.65],
    ] as const) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, quality),
      );
      if (!blob || blob.size > API_LIMITS.avatar_bytes) continue;
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("The resized photo could not be read. Try again."));
        reader.readAsDataURL(blob);
      });
    }
    throw new Error(
      "This photo could not be compressed enough. Choose a simpler or smaller image.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
