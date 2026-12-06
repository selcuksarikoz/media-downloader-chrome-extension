import {
  settings,
  extensionActive,
  mediaMutationObserver,
  mediaControls,
  trackedMedia,
  capturedVideos,
  pipState,
  mediaHoverListeners,
  visibleMedia,
  popupVideoStatuses,
  setMediaMutationObserver,
} from "./state.js";
import { createCaptureId, isInstagramPage } from "./utils.js";
import {
  buildMediaActionButtons,
  attachActionGroup,
  hideActionGroup,
  isolateActionGroupEvents,
  showActionGroup,
  setButtonLabel,
} from "./action-ui.js";
import { computeActionGroupPosition } from "./action-position.js";
import { getMediaHoverTargets, isMediaActuallyVisible } from "./action-visibility.js";
import {
  isInstagramVideoPlayerMedia,
  syncInstagramNativeVideoControls,
  removeInstagramNativeVideoControls,
  applyStoryVideoFix,
  removeStoryVideoFix,
  getInstagramReelLink,
  getAssociatedVideoPlayer,
} from "./instagram.js";
import { downloadMedia, previewMedia, togglePictureInPicture } from "./media-download.js";
import { triggerTrim } from "./video-trim.js";
import { captureVideoFrame } from "./capture-core.js";
import { copyImageToClipboard, copyVideoFrameToClipboard } from "./clipboard.js";
import { openLightbox } from "./lightbox.js";
import { showToast } from "./toast.js";
import {
  createSizeBadge,
  formatImageSize,
  positionSizeBadge,
  showSizeBadge,
  hideSizeBadge,
  setSizeBadgeHover,
  isMediaInViewportLayer,
} from "./size-badge.js";

const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [aria-modal="true"]';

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

function updateSizeBadge(media, { refresh = false } = {}) {
  const badge = media._imdSizeLabel;
  if (!badge) return;
  if (!media.isConnected || !visibleMedia.has(media) || !isMediaActuallyVisible(media)) {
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

let sizeBadgeFrame = null;
let sizeBadgeRefreshPending = false;
let sizeBadgeDialogTimer = null;

function scheduleSizeBadgeReconcile(refresh = false) {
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
function scheduleDialogBadgeReconcile() {
  scheduleSizeBadgeReconcile(true);
  if (sizeBadgeDialogTimer !== null) clearTimeout(sizeBadgeDialogTimer);
  sizeBadgeDialogTimer = setTimeout(() => {
    sizeBadgeDialogTimer = null;
    scheduleSizeBadgeReconcile(true);
  }, 350);
}

window.addEventListener("scroll", () => scheduleSizeBadgeReconcile(), true);
window.addEventListener("resize", () => scheduleSizeBadgeReconcile(true));

export const mediaIntersectionObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      const media = entry.target;
      if (entry.isIntersecting && entry.intersectionRatio > 0) {
        visibleMedia.add(media);
        processMedia(media);
        updateSizeBadge(media, { refresh: true });
        return;
      }
      visibleMedia.delete(media);
      if (media._imdSizeLabel) {
        hideSizeBadge(media._imdSizeLabel);
      }
      const group = mediaControls.get(media);
      if (group) hideActionGroup(group);
    });
  },
  { root: null, threshold: [0, 0.01] },
);

export const mediaResizeObserver = new ResizeObserver((entries) => {
  entries.forEach(({ target }) => {
    if (!target.dataset.imdProcessed) {
      processMedia(target);
      return;
    }
    const group = mediaControls.get(target);
    if (visibleMedia.has(target) && group?.classList.contains("imd-show")) {
      const rect = target.getBoundingClientRect();
      const width = group.offsetWidth || 86;
      const height = group.offsetHeight || 40;
      const gap = 10;
      const { top, left } = computeActionGroupPosition(
        rect,
        width,
        height,
        gap,
        settings.buttonPosition,
      );
      group.style.top = `${top}px`;
      group.style.left = `${left}px`;
    }
    if (target._imdSizeLabel) updateSizeBadge(target, { refresh: true });
  });
});

function isValidMedia(media) {
  const width = media.clientWidth || media.width;
  const height = media.clientHeight || media.height;
  if (width < settings.minWidth || height < settings.minWidth) {
    // For videos, be more lenient - they might not have dimensions until played
    // or might be in a container on Instagram
    if (media.tagName === "VIDEO") {
      const isIG = isInstagramPage();
      if (isIG) {
        // On Instagram, check if video has a source or can play
        if (media.currentSrc || media.src || media.querySelector("source[src]")) {
          return true;
        }
        // Also check parent containers for reel/post context
        const reelLink = getInstagramReelLink(media);
        const player = getAssociatedVideoPlayer(media);
        if (reelLink || player) return true;
      }
      // For non-Instagram, wait for metadata
      if (!media.dataset.imdWaiting) {
        media.dataset.imdWaiting = "true";
        media.addEventListener("loadedmetadata", () => processMedia(media), { once: true });
      }
      return false;
    }
    return false;
  }
  if (media.dataset.imdProcessed) return false;
  return true;
}

export function processMedia(media) {
  if (!extensionActive || !media.isConnected) return;
  const isImage = media.tagName === "IMG";
  const isLoaded = isImage ? media.complete : true;
  if (!isLoaded) {
    if (!media.dataset.imdWaiting) {
      media.dataset.imdWaiting = "true";
      media.addEventListener("load", () => processMedia(media), { once: true });
    }
    return;
  }

  if (!isValidMedia(media)) {
    if (media.tagName === "VIDEO" && !media.dataset.imdWaiting) {
      media.dataset.imdWaiting = "true";
      media.addEventListener("loadedmetadata", () => processMedia(media), { once: true });
    }
    return;
  }

  delete media.dataset.imdWaiting;
  media.dataset.imdProcessed = "true";
  if (!isImage && !media.dataset.imdCaptureId) {
    media.dataset.imdCaptureId = createCaptureId();
  }
  if (!isImage) capturedVideos.set(media.dataset.imdCaptureId, media);
  if (!isImage) syncInstagramNativeVideoControls(media);

  trackedMedia.set(media, isImage ? "image" : "video");

  if (isImage) {
    const w = media.naturalWidth || 0;
    const h = media.naturalHeight || 0;
    if (w && h) {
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
  }

  if (settings.useContextMenu) return;

  const actionGroup = document.createElement("div");
  actionGroup.className = "imd-action-group";
  if (isInstagramVideoPlayerMedia(media)) {
    actionGroup.classList.add("imd-video-portal");
    actionGroup.popover = "manual";
  }
  isolateActionGroupEvents(actionGroup);
  const btns = buildMediaActionButtons(media);
  attachMediaActionHandlers(media, btns);
  actionGroup.append(...btns.buttons);

  const showButtons = () => {
    showActionGroup(actionGroup, media);
  };
  const hideButtons = () => hideActionGroup(actionGroup);

  const hoverTargets = getMediaHoverTargets(media);
  const hideTimer = { id: null };
  const scheduleHide = () => {
    if (hideTimer.id) clearTimeout(hideTimer.id);
    hideTimer.id = setTimeout(() => {
      hideTimer.id = null;
      const stillHovering = hoverTargets.some((t) => t.matches(":hover"));
      if (!stillHovering && !actionGroup.matches(":hover")) hideButtons();
    }, 100);
  };

  const hoverEntries = hoverTargets.map((target) => ({
    target,
    mouseenter: showButtons,
    mouseleave: scheduleHide,
  }));
  hoverEntries.forEach(({ target, mouseenter, mouseleave }) => {
    target.addEventListener("mouseenter", mouseenter);
    target.addEventListener("mouseleave", mouseleave);
  });
  mediaHoverListeners.set(media, { hoverEntries, hideTimer });

  actionGroup.addEventListener("mouseenter", showButtons);
  actionGroup.addEventListener("mouseleave", scheduleHide);

  if (btns.pipBtn) {
    const onEnterPip = () => {
      btns.pipBtn.hidden = true;
    };
    const onLeavePip = () => {
      btns.pipBtn.hidden = false;
    };
    media.addEventListener("enterpictureinpicture", onEnterPip);
    media.addEventListener("leavepictureinpicture", onLeavePip);
    pipState.set(media, { onEnterPip, onLeavePip });
    if (document.pictureInPictureElement === media) btns.pipBtn.hidden = true;
  }

  attachActionGroup(actionGroup);
  mediaControls.set(media, actionGroup);
}

export function attachMediaActionHandlers(media, btns) {
  btns.downloadBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    downloadMedia(media).catch((error) => {
      console.warn("[Media Downloader] Download could not be started:", error);
      showToast(error?.message || "Download failed.");
    });
  });
  btns.previewBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    previewMedia(media).catch((error) => {
      console.warn("[Media Downloader] Preview failed:", error);
      showToast(error?.message || "Preview failed.");
    });
  });
  btns.captureBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    captureVideoFrame(media)
      .then(({ blobUrl, dataUrl }) => {
        if (dataUrl) {
          openLightbox(media, dataUrl, blobUrl, { revokeDownloadUrl: true });
          showToast("Frame captured.");
        }
      })
      .catch((error) => {
        console.warn("[Media Downloader] Video frame capture failed:", error);
        showToast(`Frame capture failed: ${error?.message || "unknown error"}`);
      });
  });
  btns.lightboxBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openLightbox(media);
  });
  btns.pipBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    togglePictureInPicture(media);
  });
  btns.trimBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    triggerTrim(media, btns.trimBtn);
  });
  btns.copyBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const isVideo = media.tagName === "VIDEO";
      const { copiedType } = isVideo
        ? await copyVideoFrameToClipboard(media)
        : await copyImageToClipboard(media);
      setButtonLabel(btns.copyBtn, "Copied!");
      showToast(copiedType ? `Copied to clipboard (${copiedType})` : "Copied to clipboard.");
      setTimeout(() => {
        setButtonLabel(
          btns.copyBtn,
          isVideo ? "Copy current frame to clipboard" : "Copy image to clipboard",
        );
      }, 1500);
    } catch (error) {
      console.warn("[Media Downloader] Copy to clipboard failed:", error);
      setButtonLabel(btns.copyBtn, "Copy failed");
      showToast("Copy to clipboard failed.");
    }
  });
}

export function cleanupMedia(media) {
  if (media._imdSizeLabelCleanup) {
    media._imdSizeLabelCleanup();
    delete media._imdSizeLabel;
    delete media._imdSizeLabelCleanup;
  }
  const group = mediaControls.get(media);
  if (group) group.remove();
  if (media.dataset.imdCaptureId) {
    capturedVideos.delete(media.dataset.imdCaptureId);
    popupVideoStatuses.delete(media.dataset.imdCaptureId);
  }
  const pipListeners = pipState.get(media);
  if (pipListeners) {
    media.removeEventListener("enterpictureinpicture", pipListeners.onEnterPip);
    media.removeEventListener("leavepictureinpicture", pipListeners.onLeavePip);
    pipState.delete(media);
  }
  const hoverData = mediaHoverListeners.get(media);
  if (hoverData) {
    if (hoverData.hideTimer.id) clearTimeout(hoverData.hideTimer.id);
    hoverData.hoverEntries.forEach(({ target, mouseenter, mouseleave }) => {
      target.removeEventListener("mouseenter", mouseenter);
      target.removeEventListener("mouseleave", mouseleave);
    });
    mediaHoverListeners.delete(media);
  }
  removeInstagramNativeVideoControls(media);
  mediaControls.delete(media);
  trackedMedia.delete(media);
  removeStoryVideoFix(media);
  visibleMedia.delete(media);
  mediaIntersectionObserver.unobserve(media);
  mediaResizeObserver.unobserve(media);
  delete media.dataset.imdProcessed;
  delete media.dataset.imdWaiting;
  delete media.dataset.imdMediaType;
  delete media._imdSizeBadgeAbsolute;
}

export function trackMedia(media) {
  if (!extensionActive) return;
  if (media.closest(".imd-lightbox-overlay")) return;
  media.dataset.imdMediaType = media.tagName === "VIDEO" ? "video" : "image";
  if (media.tagName === "VIDEO") {
    media.controls = settings.showVideoControls;
    applyStoryVideoFix(media);
    syncInstagramNativeVideoControls(media);
  }
  mediaResizeObserver.observe(media);
  mediaIntersectionObserver.observe(media);
  processMedia(media);
}

export function processAllMedia() {
  document.querySelectorAll("img, video").forEach(trackMedia);
}

export function rebuildAllMedia() {
  document.querySelectorAll("img, video").forEach((media) => {
    if (mediaControls.has(media) || trackedMedia.has(media)) cleanupMedia(media);
  });
  processAllMedia();
}

export function startObserver() {
  if (mediaMutationObserver) return;
  const observer = new MutationObserver((mutations) => {
    const removedMedia = new Set();
    let dialogChanged = false;
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        if (node.matches(DIALOG_SELECTOR) || node.querySelector(DIALOG_SELECTOR)) {
          dialogChanged = true;
        }
        if (node.matches("img, video")) trackMedia(node);
        else node.querySelectorAll("img, video").forEach(trackMedia);
      });
      mutation.removedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        if (node.matches(DIALOG_SELECTOR) || node.querySelector(DIALOG_SELECTOR)) {
          dialogChanged = true;
        }
        if (node.matches("img, video")) removedMedia.add(node);
        node.querySelectorAll("img, video").forEach((m) => removedMedia.add(m));
      });
    });
    queueMicrotask(() => {
      removedMedia.forEach((media) => {
        if (!media.isConnected) cleanupMedia(media);
      });
      // A modal opening can move an already-processed image into a new
      // stacking/positioning context; refresh the cached badge placement.
      if (dialogChanged) scheduleDialogBadgeReconcile();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  setMediaMutationObserver(observer);
}

export function updateVideoControls() {
  document.querySelectorAll("video").forEach((video) => {
    video.controls = settings.showVideoControls;
    applyStoryVideoFix(video);
    syncInstagramNativeVideoControls(video);
  });
}

export function findTrackedAncestor(el) {
  let node = el;
  while (node && node !== document.body) {
    if (trackedMedia.has(node)) return node;
    node = node.parentElement || node.getRootNode?.()?.host;
  }
  return null;
}

export function getMediaAtPoint(x, y) {
  const stack = document.elementsFromPoint(x, y);
  for (const el of stack) {
    const found = findTrackedAncestor(el);
    if (found) return found;
  }
  return null;
}
