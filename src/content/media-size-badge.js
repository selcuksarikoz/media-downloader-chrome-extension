/**
 * On-page size badges for tracked images: creation, placement, visibility
 * reconciliation, the `showSizeBadge` setting, and cleanup. The lightbox keeps
 * its own size info and is not affected by this module.
 */
import { settings, trackedMedia, visibleMedia } from "./state.js";
import { getMediaHoverTargets, isMediaActuallyVisible } from "./action-visibility.js";
import {
  createSizeBadge,
  formatImageSize,
  positionSizeBadge,
  showSizeBadge,
  hideSizeBadge,
  setSizeBadgeHover,
  isMediaInViewportLayer,
} from "./size-badge.js";

export const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [aria-modal="true"]';

/** The badge is on unless the user explicitly turned it off. */
export function isSizeBadgeEnabled() {
  return settings.showSizeBadge !== false;
}

/** Images can be stacked in carousels/modals; only the presented one gets a badge. */
function isMediaInDialog(media) {
  return Boolean(media.closest(DIALOG_SELECTOR));
}

/** Intersection of the media rect with the viewport, or null when off-screen. */
function getVisibleMediaBounds(media) {
  const rect = media.getBoundingClientRect();
  const left = Math.max(rect.left, 0);
  const top = Math.max(rect.top, 0);
  const right = Math.min(rect.right, window.innerWidth);
  const bottom = Math.min(rect.bottom, window.innerHeight);
  if (right - left < 1 || bottom - top < 1) return null;
  return { rect, left, top, right, bottom };
}

/** True when this media, not another image, is the topmost media at its center. */
function isTopmostMediaInBounds(media, bounds) {
  const x = (bounds.left + bounds.right) / 2;
  const y = (bounds.top + bounds.bottom) / 2;
  const stack = document.elementsFromPoint(x, y);
  for (const element of stack) {
    if (element.tagName === "IMG" || element.tagName === "VIDEO") {
      return element === media;
    }
  }
  return false;
}

export function updateSizeBadge(media, { refresh = false } = {}) {
  const badge = media._imdSizeLabel;
  if (!badge) return;
  if (
    !isSizeBadgeEnabled() ||
    !media.isConnected ||
    !visibleMedia.has(media) ||
    !isMediaActuallyVisible(media)
  ) {
    hideSizeBadge(badge);
    return;
  }

  const inDialog = isMediaInDialog(media);
  const bounds = getVisibleMediaBounds(media);
  // Carousel slides and covered images share the viewport with the active one;
  // hide their badges so only the presented image shows its size.
  if (!bounds || ((inDialog || refresh) && !isTopmostMediaInBounds(media, bounds))) {
    hideSizeBadge(badge);
    return;
  }

  if (refresh || media._imdSizeBadgeAbsolute === undefined) {
    media._imdSizeBadgeAbsolute = !isMediaInViewportLayer(media);
  }
  const absolute = media._imdSizeBadgeAbsolute;
  badge.style.position = absolute ? "absolute" : "fixed";
  positionSizeBadge(badge, bounds.rect, media, { absolute, refresh });
  showSizeBadge(badge);
}

/** Hide a badge without removing it (for example when the media leaves view). */
export function hideMediaSizeBadge(media) {
  if (media._imdSizeLabel) hideSizeBadge(media._imdSizeLabel);
}

let sizeBadgeFrame = null;
let sizeBadgeRefreshPending = false;
let sizeBadgeDialogTimer = null;

export function scheduleSizeBadgeReconcile(refresh = false) {
  sizeBadgeRefreshPending = sizeBadgeRefreshPending || refresh;
  if (sizeBadgeFrame !== null) return;
  sizeBadgeFrame = requestAnimationFrame(() => {
    sizeBadgeFrame = null;
    const refreshNow = sizeBadgeRefreshPending;
    sizeBadgeRefreshPending = false;
    trackedMedia.forEach((type, media) => {
      if (type !== "image" || !media._imdSizeLabel) return;
      updateSizeBadge(media, { refresh: refreshNow });
    });
  });
}

/**
 * Instagram fades a post modal in. The image is still `opacity: 0` when the
 * first intersection callback runs, so retry once the open animation settles.
 */
export function scheduleDialogBadgeReconcile() {
  scheduleSizeBadgeReconcile(true);
  if (sizeBadgeDialogTimer !== null) clearTimeout(sizeBadgeDialogTimer);
  sizeBadgeDialogTimer = setTimeout(() => {
    sizeBadgeDialogTimer = null;
    scheduleSizeBadgeReconcile(true);
  }, 350);
}

/**
 * Create the persistent badge for a tracked image. No-op when the setting is
 * off, the image has no natural size yet, or a badge already exists.
 */
export function attachMediaSizeBadge(media) {
  if (!isSizeBadgeEnabled() || media.tagName !== "IMG" || media._imdSizeLabel) return;
  const w = media.naturalWidth || 0;
  const h = media.naturalHeight || 0;
  if (!w || !h) return;

  // Persistent size badge at the image's bottom-left, dimmed until hover.
  const sizeLabel = createSizeBadge(formatImageSize(w, h));
  document.body.appendChild(sizeLabel);
  media._imdSizeLabel = sizeLabel;

  // Dim the badge at rest and reveal it while the media is hovered.
  const badgeHoverTargets = getMediaHoverTargets(media);
  const updateBadgeHover = () => {
    setSizeBadgeHover(
      sizeLabel,
      badgeHoverTargets.some((target) => target.matches(":hover")),
    );
  };
  badgeHoverTargets.forEach((target) => {
    target.addEventListener("mouseenter", updateBadgeHover);
    target.addEventListener("mouseleave", updateBadgeHover);
  });

  media._imdSizeLabelCleanup = () => {
    badgeHoverTargets.forEach((target) => {
      target.removeEventListener("mouseenter", updateBadgeHover);
      target.removeEventListener("mouseleave", updateBadgeHover);
    });
    sizeLabel.remove();
  };

  // The intersection/scroll reconciliation decides whether this specific
  // image is presented and shows the badge.
  hideSizeBadge(sizeLabel);
  if (visibleMedia.has(media)) {
    updateSizeBadge(media, { refresh: true });
  }
}

/** Remove a media's badge, its hover listeners, and cached placement. */
export function detachMediaSizeBadge(media) {
  if (media._imdSizeLabelCleanup) media._imdSizeLabelCleanup();
  delete media._imdSizeLabel;
  delete media._imdSizeLabelCleanup;
  delete media._imdSizeBadgeAbsolute;
}

/** Apply a live `showSizeBadge` change to every tracked image on the page. */
export function applySizeBadgeSetting() {
  const enabled = isSizeBadgeEnabled();
  trackedMedia.forEach((type, media) => {
    if (type !== "image") return;
    if (enabled) attachMediaSizeBadge(media);
    else detachMediaSizeBadge(media);
  });
  if (enabled) scheduleSizeBadgeReconcile(true);
}

window.addEventListener("scroll", () => scheduleSizeBadgeReconcile(), true);
window.addEventListener("resize", () => scheduleSizeBadgeReconcile(true));
