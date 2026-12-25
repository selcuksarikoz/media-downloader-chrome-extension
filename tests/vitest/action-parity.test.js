// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { buildMediaActionButtons, updatePreviewButtonVisibility } from "../../src/content/action-ui.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import { mediaControls, setContextMenuEl, setContextMenuMedia, setSettings } from "../../src/content/state.js";

beforeEach(() => {
  document.body.innerHTML = "";
  mediaControls.clear();
  setContextMenuEl(null);
  setContextMenuMedia(null);
  setSettings({ ...DEFAULT_SETTINGS });
});

it.each(["https://example.test/clip.mp4", "blob:https://example.test/stream"])(
  "exposes current-frame preview for video source %s", (url) => {
    const video = document.createElement("video");
    video.src = url;
    const buttons = buildMediaActionButtons(video);
    expect(buttons.previewBtn.hidden).toBe(false);
    expect(buttons.previewBtn.title).toBe("Preview current video frame");
  },
);

it("updates the preview setting on existing hover controls and the open context menu", () => {
  const video = document.createElement("video");
  const image = document.createElement("img");
  const hover = document.createElement("div");
  const menu = document.createElement("div");
  hover.append(...buildMediaActionButtons(video).buttons);
  menu.append(...buildMediaActionButtons(image).buttons);
  mediaControls.set(video, hover);
  setContextMenuEl(menu);
  setContextMenuMedia(image);
  for (const visible of [false, true]) {
    setSettings({ ...DEFAULT_SETTINGS, showPreviewButton: visible });
    updatePreviewButtonVisibility();
    expect(hover.querySelector(".imd-preview-btn").hidden).toBe(!visible);
    expect(menu.querySelector(".imd-preview-btn").hidden).toBe(!visible);
  }
});
