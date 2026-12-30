/**
 * Hotlink-protected direct media downloads.
 *
 * Some CDNs answer extension-initiated downloads with an error body (often a
 * small JSON document) instead of the media, because the download request
 * carries no `Referer`. Chromium refuses to let an extension set `Referer`
 * through `chrome.downloads.download({ headers })` ("Unsafe request header
 * name"), and both `fetch(url, { referrer })` and a `Referer` header are
 * dropped for service-worker requests. A declarativeNetRequest header rewrite
 * is the only supported way to attach it, and it applies to extension fetches
 * only, never to `chrome.downloads` requests.
 *
 * So the blocked case is served by fetching the media with a rewritten
 * `Referer` and handing the resulting blob to the normal download pipeline.
 * Everything else keeps using the direct URL download.
 */

import { getDnr, withHeaderRule } from "./dnr-headers.js";

const MAX_BLOB_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const BLOCKED_CONTENT_TYPE = /^(?:application\/(?:json|xml|xhtml\+xml)|text\/)/i;
const MEDIA_CONTENT_TYPE = /^(?:image|video|audio)\//i;

const PROBE_CACHE_TTL_MS = 60_000;
const MAX_CACHED_PROBES = 100;
// URL -> { promise, expires }. Caching the in-flight promise also dedupes two
// downloads of the same URL started in quick succession.
const probeCache = new Map();

function isHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

/** Whether the referrer-rewritten fetch fallback is available at all. */
export function canFetchWithReferrer(url) {
  return isHttpUrl(url) && Boolean(getDnr());
}

function parseContentLength(header) {
  const value = Number(header);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

const BOT_HEADERS = ["Origin", "Sec-Fetch-Site", "Sec-Fetch-Mode", "Sec-Fetch-Dest"];

/** Strip the headers that make an extension/CDN fetch look nothing like a
 *  browser image request. Some CDNs challenge requests carrying an extension
 *  Origin or missing Sec-Fetch hints. */
function strippedBotHeaders() {
  return BOT_HEADERS.map((header) => ({ header, operation: "remove" }));
}

/** Perform the actual network probe, or return null when the outcome is unknown. */
async function probeNetwork(url) {
  // A `chrome.downloads` request carries no Origin, Referer or Sec-Fetch-*
  // headers, while a worker fetch always does and may be let through. Strip
  // them so the probe sees what the real download would get.
  const stripped = [{ header: "Referer", operation: "remove" }, ...strippedBotHeaders()];
  let response;
  try {
    response = await withHeaderRule({ url, requestHeaders: stripped }, () =>
      fetch(url, { method: "HEAD", cache: "no-store", redirect: "follow" }),
    );
  } catch {
    return null;
  }
  const contentType = response.headers.get("Content-Type") || "";
  const blocked =
    response.status === 401 ||
    response.status === 403 ||
    (response.ok && BLOCKED_CONTENT_TYPE.test(contentType));
  const length = parseContentLength(response.headers.get("Content-Length"));
  return {
    blocked,
    ...(response.ok && MEDIA_CONTENT_TYPE.test(contentType) ? { contentType } : {}),
    fetchable: length === 0 || length <= MAX_BLOB_DOWNLOAD_BYTES,
  };
}

/**
 * Cheap, cached probe for hotlink protection. It reports a blocked URL only
 * when the server is known to answer with something that is not the media, and
 * refuses the buffered path for media too large to hold in the service worker.
 * Anything unknown (HEAD unsupported, network error) keeps the direct path and
 * is never cached, so a transient failure can be retried on the next download.
 */
export async function probeHotlinkProtection(url) {
  if (!canFetchWithReferrer(url)) return { blocked: false, fetchable: false };
  const cached = probeCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.promise;

  let pending;
  pending = probeNetwork(url).then((result) => {
    if (result) return result;
    // Unknown outcome: drop the entry so the next download probes again.
    if (probeCache.get(url)?.promise === pending) probeCache.delete(url);
    return { blocked: false, fetchable: false };
  });

  probeCache.set(url, { promise: pending, expires: Date.now() + PROBE_CACHE_TTL_MS });
  while (probeCache.size > MAX_CACHED_PROBES) {
    probeCache.delete(probeCache.keys().next().value);
  }
  return pending;
}

/**
 * Fetch a URL as the browser itself would: a `Referer` pointing at the CDN's
 * own origin and no extension Origin/Sec-Fetch headers. Shared by the download
 * fallback and by image copy/crop, which otherwise get a 403 on hotlinked
 * media even though the page displays it fine.
 */
export async function fetchWithReferer(url, init) {
  let referrer;
  try {
    referrer = `${new URL(url).origin}/`;
  } catch {
    throw new TypeError("Media URL must be an absolute http(s) URL.");
  }
  const requestHeaders = [
    ...strippedBotHeaders(),
    { header: "Referer", operation: "set", value: referrer },
  ];
  return withHeaderRule({ url, requestHeaders }, () =>
    fetch(url, {
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      ...init,
    }),
  );
}

export async function fetchMediaWithReferrer(url) {
  const response = await fetchWithReferer(url);
  if (!response.ok) {
    throw new Error(`Fetch failed (${response.status}).`);
  }
  const contentType = response.headers.get("Content-Type") || "";
  if (BLOCKED_CONTENT_TYPE.test(contentType)) {
    throw new Error("The server rejected the download (hotlink protection).");
  }
  if (contentType && !MEDIA_CONTENT_TYPE.test(contentType)) {
    throw new Error(`Unexpected media type (${contentType}).`);
  }
  return response.blob();
}
