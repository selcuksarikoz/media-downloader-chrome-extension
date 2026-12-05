import { settings } from "./state.js";
import { getFrameCaptureFormat, getClipboardImageFormat } from "./utils.js";
import { captureVideoFrameBlobWithFallbacks } from "./capture-core.js";
import { resolveHighestResolutionImageUrl } from "./image-resolution.js";
import { fetchImageBlob, fetchImageBlobViaBackground } from "./media-fetch.js";
import { convertImageBlobToFormat } from "./image-format.js";

export async function copyImageToClipboard(image) {
  const url = await resolveHighestResolutionImageUrl(image);
  let blob;
  try {
    blob = await fetchImageBlob(url);
  } catch {
    blob = await fetchImageBlobViaBackground(url);
  }
  const copiedType = await copyBlobToClipboard(blob);
  return { copiedType };
}

export async function copyVideoFrameToClipboard(video) {
  const preferredFormat = getFrameCaptureFormat(settings.captureType);
  const clipboardFormat = getClipboardImageFormat(preferredFormat);
  const blob = await captureVideoFrameBlobWithFallbacks(video, clipboardFormat.extension);
  const copiedType = await copyBlobToClipboard(blob);
  return { copiedType };
}

/** Write an image blob to the system clipboard. */
async function copyBlobToClipboard(blob) {
  if (
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== "function" ||
    typeof ClipboardItem === "undefined"
  ) {
    throw new Error("Clipboard is not available on this page (an HTTPS page is required).");
  }

  // Cross-origin or opaque-response blobs are rejected by Chromium's clipboard
  // sanitizer unless they are first rasterized through a canvas. Always
  // re-encode to PNG so the same code path works for direct, CORS, and
  // non-CORS images (and captured video frames) without relying on the
  // server-supplied Content-Type or `ClipboardItem.supports` heuristics.
  const png = await convertImageBlobToFormat(blob, getFrameCaptureFormat("png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  return "png";
}
