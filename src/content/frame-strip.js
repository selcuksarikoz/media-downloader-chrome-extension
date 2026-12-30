import { downloadBlobFile } from "./blob-status.js";
import { scheduleReposition } from "./action-visibility.js";
import { captureVideoFrameBlobWithFallbacks } from "./capture-core.js";
import { renderFrameStrip } from "./frame-strip-export.js";
import { createFrameStripView } from "./frame-strip-view.js";
import {
  extensionActive,
  frameStripPanel,
  frameStripSessions,
  lightboxOpen,
  pendingFrameCaptures,
  setFrameStripPanel,
  settings,
} from "./state.js";
import { showToast } from "./toast.js";
import { getVideoUrl } from "./video-resolution.js";

const MAX_FRAMES = 12;

function syncPanel(panel) {
  const { video, session, view } = panel;
  view.sync({
    capturing: pendingFrameCaptures.has(video),
    saving: session.saving,
    full: session.frames.length >= MAX_FRAMES,
    empty: session.frames.length === 0,
  });
}

function renderPanel(panel, addedFrame) {
  panel.view.render(panel.session.frames, addedFrame);
  syncPanel(panel);
  scheduleReposition();
}

export function closeFrameStrip(video) {
  if (!frameStripPanel || (video && frameStripPanel.video !== video)) return;
  const { controller, view } = frameStripPanel;
  setFrameStripPanel(null);
  controller.abort();
  view.destroy();
  scheduleReposition();
}

function onVideoEmptied(event) {
  discardFrameStrip(event.currentTarget);
}

export function discardFrameStrip(video) {
  video.removeEventListener("emptied", onVideoEmptied);
  frameStripSessions.delete(video);
  closeFrameStrip(video);
}

export async function openFrameStrip(video) {
  if (!showFrameStrip(video)) return false;
  return addFrameToStrip(video);
}

function showFrameStrip(video) {
  if (!extensionActive || lightboxOpen || !video.isConnected || video.ownerDocument !== document) {
    return;
  }
  const source = getVideoUrl(video);
  if (frameStripPanel?.video === video && frameStripPanel.session.source === source) {
    frameStripPanel.view.add.focus();
    return frameStripPanel;
  }
  closeFrameStrip();
  let session = frameStripSessions.get(video);
  if (session?.source !== source) {
    session = { source, frames: [], saving: false };
    frameStripSessions.set(video, session);
    // Closed strips keep their frames until this media resource is unloaded.
    video.addEventListener("emptied", onVideoEmptied);
  }

  const controller = new AbortController();
  const view = createFrameStripView({
    onAdd: () =>
      addFrameToStrip(video).catch((error) => showToast(`Frame capture failed: ${error.message}`)),
    onSave: () => saveFrameStrip(panel),
    onRemove: (frame) => {
      session.frames = session.frames.filter((entry) => entry !== frame);
      renderPanel(panel);
      view.add.focus();
    },
    onClose: () => closeFrameStrip(video),
    signal: controller.signal,
  });
  const panel = { video, session, view, controller };
  setFrameStripPanel(panel);
  document.body.append(view.element);
  view.element.showPopover?.();
  renderPanel(panel);
  view.add.focus();
  return panel;
}

export async function addFrameToStrip(video) {
  let panel = frameStripPanel;
  if (panel?.video !== video || lightboxOpen || pendingFrameCaptures.has(video)) return false;
  if (!extensionActive || !video.isConnected || video.ownerDocument !== document) {
    closeFrameStrip(video);
    throw new Error("Video is no longer on the page.");
  }
  if (getVideoUrl(video) !== panel.session.source) {
    panel = showFrameStrip(video);
    if (!panel) return false;
  }
  const { session } = panel;
  if (session.saving || session.frames.length >= MAX_FRAMES) return false;

  const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  pendingFrameCaptures.add(video);
  syncPanel(panel);
  try {
    const blob = await captureVideoFrameBlobWithFallbacks(video);
    if (
      !extensionActive ||
      !video.isConnected ||
      getVideoUrl(video) !== session.source ||
      frameStripSessions.get(video) !== session
    ) {
      return false;
    }
    const frame = { blob, time };
    session.frames.push(frame);
    session.frames.sort((a, b) => a.time - b.time);
    if (frameStripPanel?.session === session) renderPanel(frameStripPanel, frame);
    return true;
  } finally {
    pendingFrameCaptures.delete(video);
    if (frameStripPanel?.video === video) syncPanel(frameStripPanel);
  }
}

async function saveFrameStrip(panel) {
  const { session } = panel;
  if (session.saving || !session.frames.length) return;
  session.saving = true;
  syncPanel(panel);
  try {
    const { blob, filename } = await renderFrameStrip(session.frames);
    const saved = await downloadBlobFile(
      blob,
      filename,
      settings.downloadFolder,
      settings.showSaveAs,
    );
    if (saved) showToast("Frame strip saved.");
  } catch (error) {
    showToast(`Frame strip could not be saved: ${error.message}`);
  } finally {
    session.saving = false;
    if (frameStripPanel?.session === session) syncPanel(frameStripPanel);
  }
}
