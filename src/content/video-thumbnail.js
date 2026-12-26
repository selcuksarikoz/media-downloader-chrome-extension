import { popupVideoThumbnails } from "./state.js";

const THUMBNAIL_WIDTH = 160;
const THUMBNAIL_QUALITY = 0.7;
const SAFE_IMAGE_URL = /^(?:https?:|data:image\/)/i;
const MAX_ANCESTOR_DEPTH = 4;
const MIN_OVERLAP_RATIO = 0.5;

function safeImageUrl(url) {
  return typeof url === "string" && SAFE_IMAGE_URL.test(url) ? url : "";
}

function overlapRatio(rect, other) {
  const width = Math.min(rect.right, other.right) - Math.max(rect.left, other.left);
  const height = Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top);
  if (width <= 0 || height <= 0) return 0;
  const area = rect.width * rect.height;
  return area > 0 ? (width * height) / area : 0;
}

function backgroundImageUrl(element) {
  const value = getComputedStyle(element).backgroundImage || "";
  const match = value.match(/url\(["']?([^"')]+)["']?\)/);
  if (!match) return "";
  try {
    return safeImageUrl(new URL(match[1], document.baseURI).href);
  } catch {
    return "";
  }
}

/**
 * Find a cover image that the page renders over or behind the video instead
 * of a `poster` attribute (Instagram overlays, custom players). Read-only.
 */
export function findPageCoverImage(video) {
  const videoRect = video.getBoundingClientRect();
  if (!videoRect.width || !videoRect.height) return "";
  let scope = video.parentElement;
  for (let depth = 0; scope && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    for (const img of scope.querySelectorAll("img")) {
      const url = safeImageUrl(img.currentSrc || img.src);
      if (!url || !img.complete || !img.naturalWidth) continue;
      if (overlapRatio(videoRect, img.getBoundingClientRect()) >= MIN_OVERLAP_RATIO) return url;
    }
    const background = backgroundImageUrl(scope);
    if (background && overlapRatio(videoRect, scope.getBoundingClientRect()) >= MIN_OVERLAP_RATIO) {
      return background;
    }
    scope = scope.parentElement;
  }
  return "";
}

/**
 * Encode the frame the video is presenting now as a small JPEG data URL.
 * Only reads the decoded frame: never plays, pauses or seeks. Returns "" for
 * cross-origin (tainted) video, undecoded or blank frames.
 */
export function captureThumbnailFrame(video) {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return "";
  const width = Math.min(THUMBNAIL_WIDTH, video.videoWidth);
  const height = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "";
  try {
    context.drawImage(video, 0, 0, width, height);
    const center = context.getImageData(width >> 1, height >> 1, 1, 1).data;
    const corner = context.getImageData(0, 0, 1, 1).data;
    const blank = [center, corner].every((px) => px[3] === 0 || !(px[0] || px[1] || px[2]));
    if (blank) return "";
    return canvas.toDataURL("image/jpeg", THUMBNAIL_QUALITY);
  } catch {
    return "";
  }
}

/**
 * Popup thumbnail for a video: its `poster`, else a page cover image, else a
 * snapshot of the current frame. Cached per element and source so repeated
 * popup scans stay stable and cheap.
 */
export function getVideoThumbnail(video) {
  const poster = safeImageUrl(video.poster);
  if (poster) return poster;
  const src = video.currentSrc || video.src || "";
  const cached = popupVideoThumbnails.get(video);
  if (cached?.src === src && cached.url) return cached.url;
  const url = findPageCoverImage(video) || captureThumbnailFrame(video);
  if (url) popupVideoThumbnails.set(video, { src, url });
  return url;
}
