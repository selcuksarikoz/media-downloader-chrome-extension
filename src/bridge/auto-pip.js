import {
  autoPipBridgeEnabled,
  autoPipBridgeVideoId,
  autoPipPageHandler,
  setAutoPipBridgeEnabled,
  setAutoPipBridgeVideoId,
  setAutoPipPageHandler,
} from "./auto-pip-state.js";
import { AUTO_PIP_CAPTIONS_EVENT, AUTO_PIP_CONFIG_EVENT } from "../shared/events.js";

function findConfiguredVideo(videoId) {
  if (!videoId) return null;
  return (
    Array.from(document.querySelectorAll("video")).find(
      (video) => video.dataset.imdCaptureId === videoId,
    ) || null
  );
}

function canEnterPictureInPicture(video) {
  let renderedWidth = 0;
  try {
    renderedWidth = video?.getBoundingClientRect().width || 0;
    video?.removeAttribute("disablepictureinpicture");
    if (video) video.disablePictureInPicture = false;
  } catch {}
  return Boolean(
    video?.isConnected &&
    !video.paused &&
    !video.ended &&
    video.readyState >= 2 &&
    renderedWidth > 470 &&
    typeof video.requestPictureInPicture === "function",
  );
}

export function initAutoPipBridge() {
  const mediaSession = navigator.mediaSession;
  if (!mediaSession?.setActionHandler || window.top !== window) return;

  const nativeSetActionHandler = mediaSession.setActionHandler.bind(mediaSession);
  const autoPipHandler = (details) => {
    const video = findConfiguredVideo(autoPipBridgeVideoId);
    const automatic = details?.reason === "contentoccluded";
    if (
      autoPipBridgeEnabled &&
      (automatic || !autoPipPageHandler) &&
      canEnterPictureInPicture(video)
    ) {
      if (
        window.documentPictureInPicture &&
        !window.dispatchEvent(
          new CustomEvent(AUTO_PIP_CAPTIONS_EVENT, {
            cancelable: true,
            detail: { videoId: autoPipBridgeVideoId, automatic },
          }),
        )
      ) {
        return;
      }
      try {
        video.requestPictureInPicture().catch(() => {});
      } catch {}
      return;
    }
    if (autoPipPageHandler) {
      autoPipPageHandler.call(mediaSession, details);
      return;
    }
  };

  const applyHandler = () => {
    try {
      nativeSetActionHandler(
        "enterpictureinpicture",
        autoPipBridgeEnabled ? autoPipHandler : autoPipPageHandler,
      );
    } catch {}
  };

  try {
    mediaSession.setActionHandler = function (action, handler) {
      if (action !== "enterpictureinpicture") {
        return nativeSetActionHandler(action, handler);
      }
      setAutoPipPageHandler(typeof handler === "function" ? handler : null);
      applyHandler();
    };
  } catch {}

  window.addEventListener(AUTO_PIP_CONFIG_EVENT, (event) => {
    const detail = event.detail;
    setAutoPipBridgeEnabled(detail?.enabled === true);
    setAutoPipBridgeVideoId(typeof detail?.videoId === "string" ? detail.videoId : "");
    applyHandler();
  });
}
