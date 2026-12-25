import { settings } from "./state.js";
import { getFrameCaptureFormat, getClipboardImageFormat } from "./utils.js";
import { captureVideoFrameBlobWithFallbacks } from "./capture-core.js";
import { resolveImageCandidateUrls } from "./image-resolution.js";
import { fetchImageBlob } from "./media-fetch.js";

const CLIPBOARD_UNAVAILABLE_MESSAGE =
  "Clipboard is not available on this page (an HTTPS page is required).";

function assertClipboardAvailable() {
  if (
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== "function" ||
    typeof ClipboardItem === "undefined"
  ) {
    throw new Error(CLIPBOARD_UNAVAILABLE_MESSAGE);
  }
}

/**
 * Start the clipboard write immediately so it stays inside the click's user
 * activation. Chromium accepts a Promise<Blob> for a ClipboardItem value and
 * waits for it while the image is fetched and re-encoded.
 */
function writePngPromise(pngPromise) {
  assertClipboardAvailable();
  const writePromise = navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
  // Mark the promise handled while preparation/encoding is still in flight;
  // callers still await the original promise below and receive its rejection.
  writePromise.catch(() => {});
  return writePromise;
}

async function awaitClipboard(pngPromise, writePromise) {
  await Promise.all([pngPromise, writePromise]);
  return "png";
}

export async function copyImageToClipboard(image, preferredUrl) {
  assertClipboardAvailable();
  const pngPromise = prepareImagePngForCopy(image, preferredUrl);
  pngPromise.catch(() => {});
  const writePromise = writePngPromise(pngPromise);
  const copiedType = await awaitClipboard(pngPromise, writePromise);
  return { copiedType };
}

export async function copyVideoFrameToClipboard(video) {
  assertClipboardAvailable();
  const preferredFormat = getFrameCaptureFormat(settings.captureType);
  const clipboardFormat = getClipboardImageFormat(preferredFormat);
  const pngPromise = captureVideoFrameBlobWithFallbacks(video, clipboardFormat.extension).then(
    (blob) => convertImageBlobToPng(blob),
  );
  pngPromise.catch(() => {});
  const writePromise = writePngPromise(pngPromise);
  const copiedType = await awaitClipboard(pngPromise, writePromise);
  return { copiedType };
}

/** Write an image blob (or a promise for one) to the system clipboard. */
export async function copyBlobToClipboard(blobOrPromise) {
  if (typeof blobOrPromise?.then === "function") blobOrPromise.catch(() => {});
  assertClipboardAvailable();
  const pngPromise = Promise.resolve(blobOrPromise).then((blob) => convertImageBlobToPng(blob));
  pngPromise.catch(() => {});
  const writePromise = writePngPromise(pngPromise);
  const copiedType = await awaitClipboard(pngPromise, writePromise);
  return copiedType;
}

async function resolveImageCopyUrls(image, preferredUrl) {
  if (preferredUrl) return [preferredUrl];
  try {
    return await resolveImageCandidateUrls(image);
  } catch {
    const fallbackUrl = image.currentSrc || image.src || "";
    return fallbackUrl ? [fallbackUrl] : [];
  }
}

/**
 * Build PNG bytes for an image copy. Prefer fetching the highest-resolution
 * URL, then fall back to drawing the already-decoded page image and finally to
 * smaller declared candidates. This covers direct, data:, blob:, revoked,
 * hotlink-protected, SVG, and CORS-blocked images.
 */
async function prepareImagePngForCopy(image, preferredUrl) {
  const urls = await resolveImageCopyUrls(image, preferredUrl);
  const [primary, ...rest] = urls;
  let lastError = null;

  if (primary) {
    try {
      return await fetchImagePng(primary);
    } catch (error) {
      lastError = error;
    }
  }

  try {
    return await drawImageElementToPng(image);
  } catch (error) {
    lastError ||= error;
  }

  for (const url of rest) {
    try {
      return await fetchImagePng(url);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("No image source is available to copy.");
}

async function fetchImagePng(url) {
  const blob = await fetchImageBlob(url);
  if (!blob?.size) throw new Error("Fetched image is empty.");
  return convertImageBlobToPng(blob);
}

/** Draw an already-loaded image element onto a canvas as PNG. */
async function drawImageElementToPng(image) {
  const width = image.naturalWidth || image.width || 0;
  const height = image.naturalHeight || image.height || 0;
  if (!width || !height) throw new Error("Image is not ready to copy.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  context.drawImage(image, 0, 0, width, height);
  return canvasToPngBlob(canvas);
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (png) => (png ? resolve(png) : reject(new Error("PNG conversion failed."))),
        "image/png",
      );
    } catch (error) {
      reject(error);
    }
  });
}

/** Re-encode any image blob into a PNG blob. */
async function convertImageBlobToPng(blob) {
  if (typeof createImageBitmap !== "function") {
    return convertImageBlobViaElement(blob, new Error("Image decoding is unavailable."));
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (error) {
    // Chromium cannot createImageBitmap some formats (notably SVG) or blobs
    // served without an image Content-Type. <img> decoding handles those.
    return convertImageBlobViaElement(blob, error);
  }
  try {
    const width = bitmap.width || 0;
    const height = bitmap.height || 0;
    if (!width || !height) throw new Error("Decoded image has no dimensions.");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.drawImage(bitmap, 0, 0);
    return await canvasToPngBlob(canvas);
  } finally {
    bitmap.close?.();
  }
}

/** Decode a blob through an object-URL <img>, then rasterize it as PNG. */
async function convertImageBlobViaElement(blob, originalError) {
  let objectUrl = null;
  try {
    objectUrl = URL.createObjectURL(blob);
    const image = await loadImageElement(objectUrl);
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || image.width || 0;
    canvas.height = image.naturalHeight || image.height || 0;
    if (!canvas.width || !canvas.height) throw new Error("Decoded image has no dimensions.");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasToPngBlob(canvas);
  } catch {
    throw originalError;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Image could not be decoded."));
    image.src = url;
  });
}
