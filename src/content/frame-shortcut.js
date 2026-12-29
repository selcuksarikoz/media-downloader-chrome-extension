import {
  CAPTURE_FRAME_SHORTCUT,
  FIND_FRAME_CAPTURE_TARGET,
  OPEN_FRAME_STRIP_SHORTCUT,
} from "../shared/frame-shortcut.js";
import { isMediaActuallyVisible } from "./action-visibility.js";
import { showCurrentVideoFrame } from "./frame-capture-action.js";
import { addFrameToStrip, openFrameStrip } from "./frame-strip.js";
import {
  capturedVideos,
  extensionActive,
  frameStripPanel,
  lightboxOpen,
  visibleMedia,
} from "./state.js";
import { showToast } from "./toast.js";

function getVisibleVideoArea(video) {
  if (
    !extensionActive ||
    document.visibilityState !== "visible" ||
    video?.ownerDocument !== document ||
    !video.isConnected ||
    !video.videoWidth ||
    !video.videoHeight ||
    !visibleMedia.has(video) ||
    !isMediaActuallyVisible(video)
  ) {
    return 0;
  }
  const rect = video.getBoundingClientRect();
  const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
  const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
  return Math.max(0, width) * Math.max(0, height);
}

function findFrameCaptureTarget() {
  let best = null;
  for (const [videoId, video] of capturedVideos) {
    const area = getVisibleVideoArea(video);
    if (area) {
      let priority = video.paused || video.ended ? 0 : 1;
      if (video === document.activeElement || video.matches(":hover")) priority = 2;
      if (frameStripPanel?.video === video) priority = 3;
      if (!best || priority > best.priority || (priority === best.priority && area > best.area)) {
        best = { videoId, priority, area };
      }
    }
  }
  return best;
}

export function initFrameShortcutMessages() {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === FIND_FRAME_CAPTURE_TARGET) {
      sendResponse({ ok: true, target: findFrameCaptureTarget() });
      return;
    }
    const opensStrip = message?.action === OPEN_FRAME_STRIP_SHORTCUT;
    if (!opensStrip && message?.action !== CAPTURE_FRAME_SHORTCUT) return;
    const video = capturedVideos.get(message.videoId);
    if (!getVisibleVideoArea(video)) {
      const error = "No visible video found.";
      if (extensionActive) showToast(error);
      sendResponse({ ok: false, error });
      return;
    }
    if (lightboxOpen) {
      const error = "Close the frame preview to continue.";
      showToast(error);
      sendResponse({ ok: false, error });
      return;
    }
    const capture = frameStripPanel?.video === video ? addFrameToStrip : showCurrentVideoFrame;
    const action = opensStrip ? openFrameStrip(video, { alwaysCapture: true }) : capture(video);
    action
      .then((ok) => sendResponse(ok ? { ok: true } : { ok: false }))
      .catch((error) => {
        showToast(`Frame capture failed: ${error.message}`);
        sendResponse({ ok: false, error: error.message });
      });
    return true;
  });
}
