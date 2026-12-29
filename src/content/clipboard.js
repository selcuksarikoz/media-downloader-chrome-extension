import { settings } from "./state.js";
import { getFrameCaptureFormat } from "./utils.js";
import { captureVideoFrameBlobWithFallbacks } from "./capture-core.js";
import { resolveImageCandidateUrls } from "./image-resolution.js";
import { fetchImageBlob } from "./media-fetch.js";

const CLIPBOARD_UNAVAILABLE_MESSAGE =
  "Clipboard is not available on this page (an HTTPS page is required).";
const PNG = getFrameCaptureFormat("png");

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
async function writeImagePromises(representations) {
  const promises = Object.values(representations);
  // Keep the encoder's rejection handled if ClipboardItem or write throws synchronously.
  promises.forEach((promise) => promise.catch(() => {}));
  const write = navigator.clipboard.write([new ClipboardItem(representations)]);
  await Promise.all([...promises, write]);
}

export async function copyImageToClipboard(image, preferredUrl) {
  assertClipboardAvailable();
  await writeImagePromises({ [PNG.mimeType]: prepareImagePngForCopy(image, preferredUrl) });
  return { copiedType: PNG.extension };
}

export function copyVideoFrameToClipboard(video) {
  return copyFrameToClipboard((format) =>
    captureVideoFrameBlobWithFallbacks(video, format.extension),
  );
}

/** Copy a newly captured frame or the frame that is already open in the lightbox. */
export async function copyFrameToClipboard(getBlob) {
  assertClipboardAvailable();
  const preferred = getFrameCaptureFormat(settings.captureType);
  const customType = `web ${preferred.mimeType}`;
  const standardSupported =
    preferred.mimeType === PNG.mimeType || ClipboardItem.supports?.(preferred.mimeType);
  const customSupported = !standardSupported && ClipboardItem.supports?.(customType);
  const format = standardSupported || customSupported ? preferred : PNG;
  const type = customSupported ? customType : format.mimeType;
  const source = getBlob(format);
  const frame = source.then((blob) =>
    blob.type === format.mimeType ? blob : convertImageBlob(blob, format),
  );
  const representations = { [type]: frame };
  if (customSupported) {
    // Keep regular image paste available alongside Chromium's web-format bytes.
    representations[PNG.mimeType] = frame.then((blob) => convertImageBlob(blob));
  }
  await writeImagePromises(representations);
  return { copiedType: customSupported ? `${format.extension} + png` : format.extension };
}

/** Write an image blob (or a promise for one) to the system clipboard. */
export async function copyBlobToClipboard(blobOrPromise) {
  if (typeof blobOrPromise?.then === "function") blobOrPromise.catch(() => {});
  assertClipboardAvailable();
  const pngPromise = Promise.resolve(blobOrPromise).then((blob) => convertImageBlob(blob));
  await writeImagePromises({ [PNG.mimeType]: pngPromise });
  return PNG.extension;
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
  return convertImageBlob(blob);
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
  return encodeCanvas(canvas, PNG);
}

function encodeCanvas(canvas, format) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) =>
          blob?.type === format.mimeType
            ? resolve(blob)
            : reject(new Error(`${format.extension.toUpperCase()} conversion failed.`)),
        format.mimeType,
        format.quality,
      );
    } catch (error) {
      reject(error);
    }
  });
}

/** Re-encode image bytes for a clipboard representation. */
async function convertImageBlob(blob, format = PNG) {
  if (typeof createImageBitmap !== "function") {
    return convertImageBlobViaElement(blob, format, new Error("Image decoding is unavailable."));
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (error) {
    // Chromium cannot createImageBitmap some formats (notably SVG) or blobs
    // served without an image Content-Type. <img> decoding handles those.
    return convertImageBlobViaElement(blob, format, error);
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
    return await encodeCanvas(canvas, format);
  } finally {
    bitmap.close?.();
  }
}

/** Decode a blob through an object-URL <img>, then rasterize it. */
async function convertImageBlobViaElement(blob, format, originalError) {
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
    return await encodeCanvas(canvas, format);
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
