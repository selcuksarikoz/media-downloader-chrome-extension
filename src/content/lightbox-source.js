import { fetchImageBlobViaBackground } from "./media-fetch.js";
import { readBlobAsDataUrl } from "../shared/utils.js";

/** Format label shown in the lightbox size badge. */
export function getImageFormatLabel({ url = "", contentType = "" } = {}) {
  const mime = contentType.match(/image\/([a-z0-9.+-]+)/i);
  const ext = mime
    ? mime[1].toLowerCase()
    : (url.match(/\.([a-z0-9]+)(?:\?|#|$)/i)?.[1] || "").toLowerCase();
  if (ext === "jpg" || ext === "jpeg" || ext === "jfif") return "JPG";
  if (ext === "png") return "PNG";
  if (ext === "webp") return "WebP";
  if (ext === "avif") return "AVIF";
  if (ext === "gif") return "GIF";
  return ext ? ext.toUpperCase() : "JPG";
}

/**
 * Fetch hotlink-protected or sandbox-origin images through the worker with
 * the referrer rewrite, then return a CSP-safe `data:` URL for the lightbox.
 */
export async function loadImageViaBackground(url) {
  const blob = await fetchImageBlobViaBackground(url);
  if (!blob?.size) throw new Error("The image could not be fetched.");
  const contentType = blob.type || "";
  if (contentType && !/^image\//i.test(contentType)) {
    throw new Error("The server did not return an image.");
  }
  const displayBlob = contentType ? blob : new Blob([blob], { type: "image/jpeg" });
  const src = await readBlobAsDataUrl(displayBlob);
  if (!src.startsWith("data:image/")) throw new Error("The image could not be decoded.");
  return { src, contentType: contentType || "image/jpeg", size: blob.size };
}
