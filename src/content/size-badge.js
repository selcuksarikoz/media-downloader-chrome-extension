/** Shared size badge used by tracked media and by the image lightbox. */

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

/** Place a fixed badge just inside the bottom-left corner of a media rect. */
export function positionSizeBadge(badge, rect) {
  badge.style.top = `${Math.max(6, rect.top + rect.height - badge.offsetHeight - 6)}px`;
  badge.style.left = `${Math.max(6, rect.left + 6)}px`;
}

export function formatImageSize(width, height) {
  return `${width}×${height}`;
}
