// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import {
  buildMediaActionButtons,
  showActionGroup,
  updatePreviewButtonVisibility,
} from "../../src/content/action-ui.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import {
  mediaControls,
  setContextMenuEl,
  setContextMenuMedia,
  setLightboxOpen,
  setSettings,
  visibleMedia,
} from "../../src/content/state.js";

beforeEach(() => {
  document.body.innerHTML = "";
  mediaControls.clear();
  setLightboxOpen(false);
  setContextMenuEl(null);
  setContextMenuMedia(null);
  setSettings({ ...DEFAULT_SETTINGS });
});

it("keeps page hover actions hidden while the lightbox owns the interaction", () => {
  const media = document.createElement("img");
  const group = document.createElement("div");
  group.className = "imd-action-group imd-show";
  document.body.append(media, group);
  visibleMedia.add(media);
  setLightboxOpen(true);
  showActionGroup(group, media);
  expect(group.classList.contains("imd-show")).toBe(false);
  setLightboxOpen(false);
});

it.each(["https://example.test/clip.mp4", "blob:https://example.test/stream"])(
  "exposes current-frame preview for video source %s",
  (url) => {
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
