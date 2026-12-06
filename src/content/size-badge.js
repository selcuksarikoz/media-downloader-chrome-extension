/** Shared size badge used by tracked media and by the image lightbox. */

const FALLBACK_BADGE_HEIGHT = 24;
const MAX_Z_INDEX = 2147483647;

// The badge lives on <body>, so it does not share the media's stacking context.
// Resolve the layer the media belongs to and place the badge just above it;
// page overlays (headers, modals, dialogs) that sit above the media then cover
// the badge instead of the badge floating over them.
function resolveMediaZIndex(media) {
  if (!media || typeof getComputedStyle !== "function") return null;

  let layer = 0;
  for (let node = media; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (!style || style.position === "static" || style.zIndex === "auto") continue;
    const parsed = Number.parseInt(style.zIndex, 10);
    // Keep the outermost value: a nested child z-index does not escape the
    // stacking context established by an ancestor.
    if (Number.isFinite(parsed)) layer = parsed;
  }

  return Math.min(Math.max(layer, 0) + 1, MAX_Z_INDEX);
}

/**
 * Media inside a fixed overlay (for example the Instagram post modal) moves with
 * the viewport, not with the document. Its badge must use viewport coordinates.
 */
export function isMediaInViewportLayer(media) {
  if (!media || typeof getComputedStyle !== "function") return false;
  for (let node = media; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style && style.position === "fixed") return true;
  }
  return false;
}

export function createSizeBadge(text, extraClass = "") {
  const badge = document.createElement("div");
  badge.className = extraClass ? `imd-size-label ${extraClass}` : "imd-size-label";
  badge.textContent = text;
  badge.hidden = true;
  return badge;
}

export function showSizeBadge(badge) {
  badge.hidden = false;
}

export function hideSizeBadge(badge) {
  badge.hidden = true;
}

/** Place a badge just inside the bottom-left corner of a media rect. */
export function positionSizeBadge(
  badge,
  rect,
  media = null,
  { absolute = false, refresh = true } = {},
) {
  // A hidden badge reports offsetHeight 0; use the rendered height so the
  // first position before showing does not push the badge below the media.
  const height = badge.offsetHeight || FALLBACK_BADGE_HEIGHT;
  // Absolute badges live on <body> in document coordinates so they scroll with
  // the page; fixed badges stay in viewport coordinates.
  const offsetX = absolute ? window.scrollX : 0;
  const offsetY = absolute ? window.scrollY : 0;
  badge.style.top = `${Math.max(6, rect.top + offsetY + rect.height - height - 6)}px`;
  badge.style.left = `${Math.max(6, rect.left + offsetX + 6)}px`;

  // Only recompute the stacking layer when the media's context may have changed
  // (shown, resized, moved into a modal); scroll updates reuse the last value.
  if (media && refresh) {
    const zIndex = resolveMediaZIndex(media);
    if (zIndex !== null) badge.style.zIndex = String(zIndex);
  }
}

/** Dim the badge by default and only make it fully opaque on media hover. */
export function setSizeBadgeHover(badge, hovered) {
  badge.classList.toggle("imd-size-hover", hovered);
}

export function formatImageSize(width, height) {
  return `${width}×${height}`;
}
