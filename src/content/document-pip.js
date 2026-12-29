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
import {
  getNetflixCaptionRoot,
  hasShowingTextTrack,
  mirrorNetflixCaptions,
} from "./pip-captions.js";
import { refreshMediaActionState } from "./action-ui.js";

const PLAYER_STYLES = `
  body { margin: 0; background: black; }
  body > video {
    display: block !important;
    position: absolute !important;
    inset: 0 !important;
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    object-fit: contain !important;
    transform: none !important;
    z-index: 0 !important;
  }
  #imd-pip-captions {
    position: absolute;
    inset: auto 5% 13%;
    z-index: 1;
    text-align: center;
    pointer-events: none;
    color: white;
    font: 600 clamp(13px, 4vw, 36px)/1.35 system-ui, sans-serif;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  #imd-pip-captions span {
    padding: 0 .25em;
    background: rgb(0 0 0 / 80%);
    box-decoration-break: clone;
  }
  #imd-pip-captions span:empty { display: none; }
  #imd-pip-play {
    position: absolute;
    inset: auto auto 8px 8px;
    z-index: 2;
    padding: 4px 8px;
    background: rgb(0 0 0 / 80%);
    color: white;
    border: 1px solid currentColor;
    border-radius: 4px;
  }
  video[controls] ~ #imd-pip-play { display: none; }
`;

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
export function requestCaptionedPip(video, { automatic = false } = {}) {
  const api = window.documentPictureInPicture;
  if (
    !api ||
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
  if (!captionRoot && !hasShowingTextTrack(video)) return null;

  const videoRect = video.getBoundingClientRect();
  const width = Math.min(640, Math.max(320, Math.round(videoRect.width)));
  const height = Math.round((width * video.videoHeight) / video.videoWidth) || 270;
  const request = api
    .requestWindow({ width, height })
    .then((pipWindow) => {
      if (
        !canMoveVideo(video) ||
        (automatic && (!settings.autoPictureInPicture || document.visibilityState !== "hidden"))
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
  const sheet = new pipWindow.CSSStyleSheet();
  sheet.replaceSync(PLAYER_STYLES);
  pipDocument.adoptedStyleSheets = [sheet];
  pipDocument.title = document.title;

  const captions = pipDocument.createElement("div");
  captions.id = "imd-pip-captions";
  const captionText = pipDocument.createElement("span");
  captionText.dir = "auto";
  captions.append(captionText);
  const playButton = pipDocument.createElement("button");
  playButton.id = "imd-pip-play";
  playButton.type = "button";
  const syncPlayButton = () => {
    playButton.textContent = video.paused ? "Play" : "Pause";
  };
  playButton.addEventListener("click", () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  });
  syncPlayButton();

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
  const removalObserver = new MutationObserver(() => {
    if (!placeholder.isConnected || video.ownerDocument !== pipDocument || !video.isConnected) {
      close();
    }
  });
  const stopMirroring = captionRoot ? mirrorNetflixCaptions(captionRoot, captionText) : null;
  const restore = () => {
    controller.abort();
    removalObserver.disconnect();
    stopMirroring?.();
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
  video.addEventListener("play", syncPlayButton, { signal });
  video.addEventListener("pause", syncPlayButton, { signal });
  video.addEventListener("ended", syncPlayButton, { signal });

  // Chromium keeps the player and decoder when this element moves to its
  // opener-owned PiP document. The placeholder records where it belongs.
  video.before(placeholder);
  pipDocument.body.append(video, captions, playButton);
  removalObserver.observe(document, { childList: true, subtree: true });
  removalObserver.observe(pipDocument.body, { childList: true });
  setDocumentPipSession({ video, placeholder, automatic, close });
  refreshMediaActionState(video);
}
