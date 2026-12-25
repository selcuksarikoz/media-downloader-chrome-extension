import { parseSrcset } from "./utils.js";
import { instagramImageCandidatesByAsset } from "./state.js";
import { getInstagramImageAssetKeys } from "../shared/instagram-image.js";
import { needsInstagramOriginal, upgradeInstagramImageCandidates } from "./instagram-post-image.js";

const SRCSET_ATTRIBUTES = ["srcset", "data-srcset", "data-lazy-srcset"];
const URL_ATTRIBUTES = [
  ["data-original", true],
  ["data-original-src", true],
  ["data-orig-file", true],
  ["data-full-src", true],
  ["data-full-url", true],
  ["data-zoom-src", true],
  ["data-zoom-image", true],
  ["data-hi-res-src", true],
  ["data-large-src", true],
  ["data-large-file", true],
  ["data-lazy-src", false],
  ["data-src", false],
];
const IMAGE_PROBE_TIMEOUT_MS = 5000;

const resolvedUrlCache = new WeakMap();

function getFormatPriority(url) {
  const ext = url.split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return 3;
  if (ext === "png") return 2;
  if (ext === "webp") return 1;
  if (ext === "avif") return 0;
  return -1;
}

export function getHighestResolutionImageUrl(img) {
  return rankImageCandidates(collectImageCandidates(img))[0]?.url || "";
}

/** Estimate an image's pixel width for cross-unit srcset comparison. */
function estimateCandidateWidth(candidate, baseWidth) {
  return candidate.width > 0 ? candidate.width : candidate.density * baseWidth;
}

/** Collect responsive, lazy-loaded, and original image URLs declared by the image. */
export function collectImageCandidates(img) {
  const candidates = new Map();
  let order = 0;
  const baseWidth = img.naturalWidth || img.width || img.clientWidth || 1;

  const add = (rawUrl, estimatedWidth = 0, originalHint = false) => {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return;
    let url;
    try {
      url = new URL(rawUrl.trim(), document.baseURI).href;
    } catch {
      return;
    }
    const existing = candidates.get(url);
    if (existing) {
      existing.estimatedWidth = Math.max(existing.estimatedWidth, estimatedWidth);
      existing.originalHint ||= originalHint;
      existing.order = order++;
      return;
    }
    candidates.set(url, { url, estimatedWidth, originalHint, order: order++ });
  };

  const picture =
    img.parentElement?.tagName === "PICTURE" ? img.parentElement : img.closest?.("picture");
  const declaredElements = [img, ...(picture ? picture.querySelectorAll("source") : [])];

  declaredElements.forEach((element) => {
    SRCSET_ATTRIBUTES.forEach((attribute) => {
      parseSrcset(element.getAttribute(attribute)).forEach((candidate) => {
        add(candidate.url, estimateCandidateWidth(candidate, baseWidth));
      });
    });
    URL_ATTRIBUTES.forEach(([attribute, originalHint]) => {
      add(element.getAttribute(attribute), 0, originalHint);
    });
  });

  add(img.src, img.naturalWidth || 0);
  add(img.currentSrc, img.naturalWidth || 0);
  const declaredCandidates = [...candidates.values()];
  const assetKeys = new Set(
    declaredCandidates.flatMap(({ url }) => getInstagramImageAssetKeys(url, document.baseURI)),
  );
  assetKeys.forEach((assetKey) => {
    instagramImageCandidatesByAsset.get(assetKey)?.forEach((candidate) => {
      add(candidate.url, candidate.width || 0);
    });
  });
  return [...candidates.values()];
}

function rankImageCandidates(candidates) {
  return [...candidates].sort((a, b) => {
    const widthDiff = b.estimatedWidth - a.estimatedWidth;
    if (widthDiff) return widthDiff;
    if (a.originalHint !== b.originalHint) return b.originalHint ? 1 : -1;
    // Prefer original formats (JPG > PNG > WebP > AVIF) when dimensions are equal
    const formatDiff = getFormatPriority(b.url) - getFormatPriority(a.url);
    if (formatDiff) return formatDiff;
    return b.order - a.order;
  });
}

async function resolveRankedImageCandidates(img) {
  let candidates = collectImageCandidates(img);
  const best = rankImageCandidates(candidates)[0];
  if (needsInstagramOriginal(best)) {
    if (await upgradeInstagramImageCandidates(img, best)) {
      candidates = collectImageCandidates(img);
    }
  }
  const unresolved = candidates.filter(({ estimatedWidth }) => !estimatedWidth);
  if (unresolved.length > 0 && typeof Image === "function") {
    await Promise.all(
      unresolved.map(async (candidate) => {
        candidate.estimatedWidth = await probeImageWidth(candidate.url);
      }),
    );
  }
  return rankImageCandidates(candidates);
}

/** Resolve candidate URLs from widest to smallest for fallback operations. */
export async function resolveImageCandidateUrls(img) {
  const cached = resolvedUrlCache.get(img);
  if (cached) {
    const others = rankImageCandidates(collectImageCandidates(img))
      .map(({ url }) => url)
      .filter(Boolean);
    return [...new Set([cached, ...others])];
  }
  const ranked = await resolveRankedImageCandidates(img);
  const urls = ranked.map(({ url }) => url).filter(Boolean);
  if (urls[0]) resolvedUrlCache.set(img, urls[0]);
  return [...new Set(urls)];
}

/** Resolve the widest declared URL, probing candidates without size descriptors. */
export async function resolveHighestResolutionImageUrl(img) {
  // Return cached result if available for consistent downloads.
  if (resolvedUrlCache.has(img)) {
    return resolvedUrlCache.get(img);
  }
  const [url = ""] = await resolveImageCandidateUrls(img);
  return url;
}

function probeImageWidth(url) {
  return new Promise((resolve) => {
    const probe = new Image();
    probe.decoding = "async";
    let settled = false;
    const finish = (width = 0, cancel = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      if (cancel) probe.removeAttribute("src");
      resolve(width);
    };
    const timer = setTimeout(() => finish(0, true), IMAGE_PROBE_TIMEOUT_MS);
    probe.onload = () => finish(probe.naturalWidth || 0);
    probe.onerror = () => finish();
    probe.src = url;
  });
}
