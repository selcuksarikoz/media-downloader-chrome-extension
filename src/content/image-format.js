/**
 * Re-encode downloaded images into the format the user chose for captures.
 *
 * Only genuinely different formats are converted: an image that already has
 * the chosen format is left alone, and animated/vector sources are passed
 * through so a single-frame conversion cannot silently destroy them.
 */

import { replaceFileExtension as replaceExtension } from "../shared/utils.js";

const MAX_CONVERSION_PIXELS = 64 * 1024 * 1024;
const ANIMATED_OR_VECTOR = new Set(["image/gif", "image/apng", "image/svg+xml"]);
const SUPPORTED_OUTPUT = new Set(["image/jpeg", "image/png", "image/webp"]);

const MIME_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

function mimeFromUrl(url) {
  try {
    const pathname = new URL(url).pathname;
    const ext = pathname.slice(pathname.lastIndexOf(".") + 1).toLowerCase();
    return MIME_BY_EXTENSION[ext] || "";
  } catch {
    return "";
  }
}

function sameFormat(mime, targetMime) {
  if (mime === targetMime) return true;
  // `image/jpg` is a common (non-standard) alias for JPEG.
  return targetMime === "image/jpeg" && mime === "image/jpg";
}

/** Whether a fetched image should be re-encoded into `format`. */
export function shouldConvertImage(blob, format, url = "") {
  if (!blob || !format || !SUPPORTED_OUTPUT.has(format.mimeType)) return false;
  const mime = (blob.type || mimeFromUrl(url)).toLowerCase();
  if (!mime || ANIMATED_OR_VECTOR.has(mime)) return false;
  return !sameFormat(mime, format.mimeType);
}

/** Filename for a downloaded image, always ending in the chosen extension. */
export function getImageDownloadFilename(url, extension) {
  let name = `image-${Date.now()}`;
  try {
    const pathname = new URL(url).pathname;
    const candidate = decodeURIComponent(pathname.slice(pathname.lastIndexOf("/") + 1));
    if (candidate) name = candidate.replace(/[^a-zA-Z0-9.\-_]/g, "_");
  } catch {}
  return replaceExtension(name, extension);
}

/** Draw a decoded bitmap into a canvas and encode it in the chosen format. */
export async function convertImageBlobToFormat(blob, format) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    if (bitmap.width * bitmap.height > MAX_CONVERSION_PIXELS) {
      throw new Error("Image is too large to convert.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { alpha: format.mimeType !== "image/jpeg" });
    context.drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (encoded) =>
          encoded ? resolve(encoded) : reject(new Error("Image could not be encoded.")),
        format.mimeType,
        format.quality,
      );
    });
  } finally {
    bitmap.close();
  }
}
