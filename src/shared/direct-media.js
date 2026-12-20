/**
 * Detection helpers for pages that expose a media file as their own document
 * (or as a sandboxed frame). Such documents can have a sandbox CSP that
 * prevents content scripts from running, so the popup needs to find the media
 * directly from the frame URL.
 */

const MEDIA_EXTENSIONS = new Map([
  ["jpg", "image"],
  ["jpeg", "image"],
  ["jfif", "image"],
  ["png", "image"],
  ["apng", "image"],
  ["gif", "image"],
  ["webp", "image"],
  ["avif", "image"],
  ["bmp", "image"],
  ["svg", "image"],
  ["ico", "image"],
  ["tif", "image"],
  ["tiff", "image"],
  ["heic", "image"],
  ["heif", "image"],
  ["mp4", "video"],
  ["m4v", "video"],
  ["webm", "video"],
  ["mov", "video"],
  ["mkv", "video"],
  ["ogv", "video"],
  ["avi", "video"],
  ["mpg", "video"],
  ["mpeg", "video"],
  ["ts", "video"],
  ["m2ts", "video"],
  ["3gp", "video"],
  ["flv", "video"],
  ["wmv", "video"],
  ["mp3", "audio"],
  ["wav", "audio"],
  ["ogg", "audio"],
  ["oga", "audio"],
  ["flac", "audio"],
  ["m4a", "audio"],
  ["aac", "audio"],
  ["opus", "audio"],
  ["weba", "audio"],
]);

/** Return "image" | "video" | "audio" when the URL clearly names a media file. */
export function getDirectMediaTypeFromUrl(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = parsed.pathname.match(/\.([a-zA-Z0-9]+)$/);
  if (!match) return null;
  return MEDIA_EXTENSIONS.get(match[1].toLowerCase()) || null;
}

/** Suggested display name for a direct media URL. */
export function getDirectMediaFilename(url) {
  try {
    const pathname = new URL(url).pathname;
    const raw = pathname.slice(pathname.lastIndexOf("/") + 1);
    if (!raw) return "";
    try {
      return decodeURIComponent(raw).replace(/[^a-zA-Z0-9.\-_]/g, "_");
    } catch {
      return raw.replace(/[^a-zA-Z0-9.\-_]/g, "_");
    }
  } catch {
    return "";
  }
}

/**
 * Build popup media entries from browser frame records. Frames whose document
 * is a sandboxed media file never run the content script, but their URL is
 * still visible through webNavigation and can be downloaded directly.
 */
export function buildDirectMediaItems(frames, tabTitle = "") {
  const items = [];
  const seen = new Set();
  for (const frame of Array.isArray(frames) ? frames : []) {
    if (!frame || typeof frame.url !== "string") continue;
    const mediaType = getDirectMediaTypeFromUrl(frame.url);
    if (!mediaType || seen.has(frame.url)) continue;
    seen.add(frame.url);
    let hostname = "";
    try {
      hostname = new URL(frame.url).hostname;
    } catch {}
    const title = getDirectMediaFilename(frame.url) || `${mediaType} file`;
    items.push({
      id: `direct-${mediaType}-${items.length}`,
      direct: true,
      directUrl: frame.url,
      mediaType,
      frameId: Number.isInteger(frame.frameId) ? frame.frameId : 0,
      title,
      pageTitle: tabTitle || hostname || "Media file",
      sourceLabel: hostname || "Direct",
    });
  }
  return items;
}

/** Direct media entries limited to downloadable videos for the popup list. */
export function buildDirectVideoItems(frames, tabTitle = "") {
  return buildDirectMediaItems(frames, tabTitle).filter((item) => item.mediaType === "video");
}
