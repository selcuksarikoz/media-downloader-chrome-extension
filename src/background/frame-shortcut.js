import {
  CAPTURE_FRAME_SHORTCUT,
  FIND_FRAME_CAPTURE_TARGET,
  FRAME_CAPTURE_COMMAND,
  FRAME_STRIP_COMMAND,
  OPEN_FRAME_STRIP_SHORTCUT,
} from "../shared/frame-shortcut.js";

const SHORTCUT_ACTIONS = new Map([
  [FRAME_CAPTURE_COMMAND, CAPTURE_FRAME_SHORTCUT],
  [FRAME_STRIP_COMMAND, OPEN_FRAME_STRIP_SHORTCUT],
]);

export async function dispatchFrameShortcut(command, tab) {
  const action = SHORTCUT_ACTIONS.get(command);
  if (!action || !Number.isInteger(tab?.id)) return;
  const tabId = tab.id;
  const frames = await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null);
  const candidates = await Promise.all(
    (frames ?? [{ frameId: 0 }]).map(async ({ frameId, documentId }) => {
      const options = documentId ? { documentId } : { frameId };
      const response = await chrome.tabs
        .sendMessage(tabId, { action: FIND_FRAME_CAPTURE_TARGET }, options)
        .catch(() => null);
      if (!response?.ok || !response.target) return null;
      const { videoId, priority, area } = response.target;
      if (
        typeof videoId !== "string" ||
        !videoId ||
        !Number.isFinite(priority) ||
        !Number.isFinite(area)
      ) {
        return null;
      }
      return { options, videoId, priority, area };
    }),
  );
  const target = candidates
    .filter(Boolean)
    .sort((a, b) => b.priority - a.priority || b.area - a.area)[0];
  const result = await chrome.tabs
    .sendMessage(
      tabId,
      { action, videoId: target?.videoId ?? null },
      target?.options ?? { frameId: 0 },
    )
    .catch(() => null);
  if (result?.ok === false && result.error) {
    console.debug("[Media Downloader] Frame shortcut:", result.error);
  }
}

export function initFrameCaptureShortcut() {
  chrome.commands.onCommand.addListener((command, tab) => {
    dispatchFrameShortcut(command, tab).catch((error) =>
      console.debug("[Media Downloader] Frame shortcut unavailable:", error),
    );
  });
}
