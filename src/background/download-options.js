/**
 * Whether an HTTP(S) URL already carries a path basename that Chromium's own
 * filename generator can use without an extension-supplied `filename`.
 * Passing a `filename` to `chrome.downloads.download` forces Chromium/Brave to
 * resolve against the default Downloads directory even when the browser's own
 * "Ask where to save" preference is enabled, breaking last-folder memory.
 */
export function hasUrlBasename(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
  try {
    const pathname = new URL(url).pathname;
    const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
    return Boolean(lastSegment) && lastSegment !== "." && lastSegment !== "..";
  } catch {
    return false;
  }
}

/**
 * Build options for chrome.downloads.download.
 *
 * Chromium treats a supplied filename as a path relative to the configured
 * Downloads directory. In Brave this also makes the Save As dialog start in
 * that directory on every call. Omitting filename while prompting lets the
 * browser reuse its last Save As location instead.
 */
export function buildBrowserDownloadOptions({
  url,
  filename,
  saveAs,
  conflictAction = "overwrite",
}) {
  const options = {
    url,
    saveAs: saveAs === true,
    conflictAction,
  };

  if (!options.saveAs && typeof filename === "string" && filename) {
    options.filename = filename;
  }

  return options;
}

const MEDIA_EXTENSIONS = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/gif", "gif"],
  ["image/svg+xml", "svg"],
  ["image/bmp", "bmp"],
  ["image/tiff", "tif"],
  ["image/x-icon", "ico"],
  ["video/webm", "webm"],
  ["video/mp4", "mp4"],
  ["video/quicktime", "mov"],
  ["video/ogg", "ogv"],
  ["video/x-matroska", "mkv"],
  ["video/mpeg", "mpeg"],
]);

export function getFilenameFromUrl(url, mediaType = "image", contentType = "") {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  const fallbackExtension =
    (mime.startsWith(mediaType + "/") && MEDIA_EXTENSIONS.get(mime)) ||
    (mediaType === "video" ? "mp4" : "jpg");
  const fallbackName = () => `${mediaType}-${Date.now()}.${fallbackExtension}`;

  if (url.startsWith("data:")) {
    const mime = url.match(/data:([^;]*);/);
    const extension = mime ? mime[1].split("/")[1] : fallbackExtension;
    return `${mediaType}-${Date.now()}.${extension}`;
  }

  try {
    const pathname = new URL(url).pathname;
    let name = pathname.slice(pathname.lastIndexOf("/") + 1);
    if (!name) return fallbackName();
    name = decodeURIComponent(name);
    name = name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
    if (!name.includes(".")) name += `.${fallbackExtension}`;
    return name;
  } catch {
    return fallbackName();
  }
}
