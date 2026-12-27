import {
  capturedVideos,
  dismissedPopupVideoIds,
  popupVideoStatuses,
  activeBlobJobIds,
  activeDirectDownloadIds,
  pendingVideoActionIds,
  activeIndependentMuxes,
  blobJobIntent,
} from "./state.js";
import { BLOB_CONTROL_EVENT, BLOB_STATUS_EVENT } from "./constants.js";
import { BLOB_JOB_ACTIVE_ACTION } from "../shared/events.js";
import { releaseMuxUrl } from "./blob-mux.js";
import { sendBlobStoreMessage } from "./blob-store.js";
import { processAllMedia } from "./media-tracking.js";
import { downloadMedia } from "./media-download.js";
import { refreshMediaActionState } from "./action-ui.js";
import { showToast } from "./toast.js";
import { isInstagramPage } from "./utils.js";
import { getInstagramReelLink } from "./instagram.js";
import { getVideoThumbnail } from "./video-thumbnail.js";

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action === "independentMuxResult" && message.muxId) {
    const entry = [...activeIndependentMuxes.values()].find(
      (candidate) => candidate.muxId === message.muxId,
    );
    if (!entry) return;
    for (const [videoId, candidate] of activeIndependentMuxes) {
      if (candidate === entry) activeIndependentMuxes.delete(videoId);
    }
    if (message.ok) entry.resolve(message);
    else {
      const error = new Error(message.error || "Independent mux failed.");
      if (message.canceled) error.name = "AbortError";
      entry.reject(error);
    }
    return;
  }
  if (message?.action === "releaseMuxUrl" && message.url) {
    releaseMuxUrl(message.url);
    return;
  }
  if (message?.action === "directDownloadStatus" && message.videoId) {
    const { videoId, status, progress, message: statusMessage } = message;
    popupVideoStatuses.set(videoId, {
      status,
      progress: Number.isFinite(progress) ? progress : null,
      message: statusMessage,
    });
    if (status === "progress") activeDirectDownloadIds.add(videoId);
    else activeDirectDownloadIds.delete(videoId);
    const video = capturedVideos.get(videoId);
    if (video) refreshMediaActionState(video);
    if (status === "complete") showToast("Download complete.");
    else if (status === "error") {
      showToast(statusMessage || "Video download failed.");
    }
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === BLOB_JOB_ACTIVE_ACTION && message.jobId) {
    // Only the frame that owns the job answers; other frames stay silent so
    // the worker sees "no receiver" when the job's page is gone.
    if (activeBlobJobIds.has(message.jobId) || blobJobIntent.has(message.jobId)) {
      // Re-claim the job on a live port so closing this tab later still runs
      // the worker's interrupted-job recovery instead of stranding its chunks.
      sendBlobStoreMessage({ action: "claim", jobId: message.jobId });
      sendResponse({ ok: true, active: true });
    }
    return;
  }
  if (message?.action === "getPopupMedia") {
    sendResponse({ ok: true, media: getPopupMediaList() });
    return;
  }
  if (message?.action === "independentMuxProgress" && message.videoId) {
    window.dispatchEvent(
      new CustomEvent(BLOB_STATUS_EVENT, {
        detail: {
          videoId: message.videoId,
          status: "progress",
          message: message.message,
          progress: message.progress,
        },
      }),
    );
    sendResponse({ ok: true });
    return;
  }
  if (message?.action === "cancelPopupMedia" && message.videoId) {
    if (!activeBlobJobIds.has(message.videoId)) {
      sendResponse({ ok: false, error: "This download cannot be canceled from the popup." });
      return;
    }
    // Same page-world control event as the on-page download panel's Cancel button.
    window.dispatchEvent(
      new CustomEvent(BLOB_CONTROL_EVENT, {
        detail: { videoId: message.videoId, action: "cancel" },
      }),
    );
    sendResponse({ ok: true });
    return;
  }
  if (message?.action === "removePopupMedia" && message.videoId) {
    dismissedPopupVideoIds.add(message.videoId);
    sendResponse({ ok: true, media: getPopupMediaList() });
    return;
  }
  if (message?.action === "clearPopupMedia") {
    capturedVideos.forEach((_video, videoId) => {
      dismissedPopupVideoIds.add(videoId);
    });
    sendResponse({ ok: true, media: [] });
    return;
  }
  if (message?.action === "rescanPopupMedia") {
    dismissedPopupVideoIds.clear();
    processAllMedia();
    sendResponse({ ok: true, media: getPopupMediaList() });
    return;
  }
  if (message?.action === "downloadPopupMedia" && message.videoId) {
    const video = capturedVideos.get(message.videoId);
    if (!video?.isConnected) {
      sendResponse({ ok: false, error: "This video is no longer on the page." });
      return;
    }
    if (
      activeBlobJobIds.has(message.videoId) ||
      activeDirectDownloadIds.has(message.videoId) ||
      pendingVideoActionIds.has(message.videoId)
    ) {
      sendResponse({ ok: false, error: "This video is already downloading." });
      return;
    }
    downloadMedia(video)
      .then(() => sendResponse({ ok: true }))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error?.message || "Video download failed.",
        }),
      );
    return true;
  }
});

export function getPopupMediaList() {
  let position = 0;
  const media = [];
  const isIG = isInstagramPage();
  capturedVideos.forEach((video, videoId) => {
    if (
      !video?.isConnected ||
      dismissedPopupVideoIds.has(videoId) ||
      !(video.currentSrc || video.src)
    ) {
      return;
    }
    position += 1;
    const source = video.currentSrc || video.src;
    let sourceLabel = "Page stream";
    let isInstagram = false;
    let isAdaptive = false;
    if (source.startsWith("blob:")) {
      sourceLabel = "Blob stream";
    } else {
      try {
        const url = new URL(source, document.baseURI);
        sourceLabel = url.hostname;
        if (url.hostname.endsWith(".fbcdn.net") || url.hostname.endsWith(".cdninstagram.com")) {
          sourceLabel = "Instagram CDN";
          isInstagram = true;
        }
        if (/\.(m3u8|mpd)(\?|$)/i.test(url.pathname)) {
          isAdaptive = true;
        }
      } catch {}
    }
    const downloadStatus = popupVideoStatuses.get(videoId);

    // Try to get a better title for Instagram
    let title = `Video ${position}`;
    if (isIG) {
      const reelLink = getInstagramReelLink(video);
      if (reelLink) {
        const href = reelLink.getAttribute("href") || "";
        const match = href.match(/(?:reel|reels|p)\/([^/]+)/);
        if (match) title = `Reel: ${match[1]}`;
      } else {
        const caption = video
          .closest('[role="article"]')
          ?.querySelector('h1, [data-testid="post-caption"]')
          ?.textContent?.trim();
        if (caption) title = caption.slice(0, 50);
      }
    } else if (video.dataset.imdVideoTitle) {
      title = video.dataset.imdVideoTitle;
    }

    media.push({
      id: videoId,
      title,
      pageTitle: document.title || location.hostname,
      sourceLabel,
      isInstagram,
      isAdaptive,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      width: video.videoWidth || 0,
      height: video.videoHeight || 0,
      poster: getVideoThumbnail(video),
      active: activeBlobJobIds.has(videoId) || activeDirectDownloadIds.has(videoId),
      playing: !video.paused && !video.ended,
      downloadStatus,
    });
  });
  return media;
}
