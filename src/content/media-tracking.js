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
import {
  getMediaHoverTargets,
  isMediaActuallyVisible,
} from "./action-visibility.js";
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
import { createSizeBadge, formatImageSize, positionSizeBadge, showSizeBadge, hideSizeBadge } from "./size-badge.js";

export const mediaIntersectionObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      const media = entry.target;
      if (entry.isIntersecting && entry.intersectionRatio > 0) {
        visibleMedia.add(media);
        processMedia(media);
        if (media._imdSizeLabel && isMediaActuallyVisible(media)) {
          showSizeBadge(media._imdSizeLabel);
          positionSizeBadge(media._imdSizeLabel, media.getBoundingClientRect());
        }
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
    if (target._imdSizeLabel && visibleMedia.has(target) && isMediaActuallyVisible(target)) {
      positionSizeBadge(target._imdSizeLabel, target.getBoundingClientRect());
      showSizeBadge(target._imdSizeLabel);
    } else if (target._imdSizeLabel) {
      hideSizeBadge(target._imdSizeLabel);
    }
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
      // Size is always visible at the image's bottom-left; no hover needed.
      const sizeLabel = createSizeBadge(formatImageSize(w, h));
      document.body.appendChild(sizeLabel);
      media._imdSizeLabel = sizeLabel;

      const position = () => positionSizeBadge(sizeLabel, media.getBoundingClientRect());
      position();
      window.addEventListener("scroll", position, true);
      window.addEventListener("resize", position);
      media._imdSizeLabelCleanup = () => {
        window.removeEventListener("scroll", position, true);
        window.removeEventListener("resize", position);
        sizeLabel.remove();
      };

      // Initially hide; IntersectionObserver will show when visible
      hideSizeBadge(sizeLabel);
      if (visibleMedia.has(media) && isMediaActuallyVisible(media)) {
        showSizeBadge(sizeLabel);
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
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1) {
          if (node.matches("img, video")) trackMedia(node);
          else node.querySelectorAll("img, video").forEach(trackMedia);
        }
      });
      mutation.removedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        if (node.matches("img, video")) removedMedia.add(node);
        node.querySelectorAll("img, video").forEach((m) => removedMedia.add(m));
      });
    });
    queueMicrotask(() => {
      removedMedia.forEach((media) => {
        if (!media.isConnected) cleanupMedia(media);
      });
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
