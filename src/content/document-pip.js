import {
  activeBlobJobIds,
  activeDirectDownloadIds,
  documentPipRequest,
  documentPipSession,
  pendingVideoActionIds,
  settings,
  setDocumentPipRequest,
  setDocumentPipSession,
  videoTrimRecordings,
} from "./state.js";
import { getNetflixCaptionRoot, hasShowingTextTrack, mirrorPipCaptions } from "./pip-captions.js";
import { normalizeAutoPipStyle } from "../shared/settings.js";
import { refreshMediaActionState } from "./action-ui.js";
import { createPipPlayer } from "./pip-player.js";
import { isNetflixPage } from "./page-context.js";

function autoUsesCustomPlayer() {
  return (
    settings.autoPictureInPicture &&
    normalizeAutoPipStyle(settings.autoPictureInPictureStyle) === "custom"
  );
}

function canMoveVideo(video) {
  const id = video.dataset.imdCaptureId;
  return (
    video.ownerDocument === document &&
    video.isConnected &&
    video.readyState >= 2 &&
    !videoTrimRecordings.has(video) &&
    !activeBlobJobIds.has(id) &&
    !activeDirectDownloadIds.has(id) &&
    !pendingVideoActionIds.has(id)
  );
}

// Return synchronously so the Media Session handler can use the same PiP token.
export function requestDocumentPip(video, { automatic = false } = {}) {
  const api = window.documentPictureInPicture;
  if (
    typeof api?.requestWindow !== "function" ||
    (automatic && !autoUsesCustomPlayer()) ||
    window.top !== window ||
    api.window ||
    document.pictureInPictureElement ||
    documentPipSession ||
    documentPipRequest ||
    !canMoveVideo(video)
  ) {
    return null;
  }
  const captionRoot = getNetflixCaptionRoot(video);
  if (!automatic && !captionRoot && !hasShowingTextTrack(video)) return null;

  const videoRect = video.getBoundingClientRect();
  const width = Math.min(640, Math.max(320, Math.round(videoRect.width)));
  const height = Math.round((width * video.videoHeight) / video.videoWidth) || 270;
  const request = api
    .requestWindow({ width, height })
    .then((pipWindow) => {
      if (
        !canMoveVideo(video) ||
        (automatic && (!autoUsesCustomPlayer() || document.visibilityState !== "hidden"))
      ) {
        pipWindow.close();
        return;
      }
      try {
        mountVideo(pipWindow, video, videoRect, captionRoot, automatic);
      } catch (error) {
        pipWindow.close();
        throw error;
      }
    })
    .finally(() => setDocumentPipRequest(null));
  setDocumentPipRequest(request);
  return request;
}

function mountVideo(pipWindow, video, rect, captionRoot, automatic) {
  const pipDocument = pipWindow.document;
  pipDocument.title = document.title;

  const captions = pipDocument.createElement("div");
  captions.id = "imd-pip-captions";
  const captionText = pipDocument.createElement("span");
  captionText.dir = "auto";
  captions.append(captionText);
  const placeholder = document.createElement("div");
  placeholder.setAttribute("aria-hidden", "true");
  const style = getComputedStyle(video);
  Object.assign(placeholder.style, {
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    position: style.position === "absolute" || style.position === "fixed" ? style.position : "",
    inset: style.inset,
  });

  const controller = new AbortController();
  const { signal } = controller;
  // Netflix owns seeking through its page player. Writing currentTime here can interrupt it.
  const { elements, updateSubtitles } = createPipPlayer(pipWindow, video, signal, {
    allowSeeking: !isNetflixPage(video.ownerDocument),
  });
  mirrorPipCaptions(video, captionRoot, captionText, signal);
  const removalObserver = new MutationObserver(() => {
    if (!placeholder.isConnected || video.ownerDocument !== pipDocument || !video.isConnected) {
      close();
    }
  });
  const restore = () => {
    controller.abort();
    removalObserver.disconnect();
    if (video.ownerDocument === pipDocument && placeholder.isConnected) {
      placeholder.replaceWith(video);
    } else {
      placeholder.remove();
      if (video.ownerDocument === pipDocument) video.remove();
    }
    setDocumentPipSession(null);
    refreshMediaActionState(video);
  };
  const close = () => {
    restore();
    pipWindow.close();
  };
  pipWindow.addEventListener("pagehide", restore, { signal, once: true });
  window.addEventListener("pagehide", close, { signal, once: true });

  // Chromium keeps the player and decoder when this element moves to its
  // opener-owned PiP document. The placeholder records where it belongs.
  video.before(placeholder);
  pipDocument.body.append(video, captions, ...elements);
  removalObserver.observe(document, { childList: true, subtree: true });
  removalObserver.observe(pipDocument.body, { childList: true });
  setDocumentPipSession({ video, placeholder, automatic, close, updateSubtitles });
  refreshMediaActionState(video);
}
