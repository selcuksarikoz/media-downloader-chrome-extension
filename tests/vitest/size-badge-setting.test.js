// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import { setSettings, settings, trackedMedia, visibleMedia } from "../../src/content/state.js";
import {
  applySizeBadgeSetting,
  attachMediaSizeBadge,
  detachMediaSizeBadge,
} from "../../src/content/media-size-badge.js";

function trackImage(width = 1920, height = 1080) {
  const img = document.createElement("img");
  Object.defineProperty(img, "naturalWidth", { value: width });
  Object.defineProperty(img, "naturalHeight", { value: height });
  img.getBoundingClientRect = () => ({
    top: 10,
    left: 10,
    width: 400,
    height: 300,
    right: 410,
    bottom: 310,
  });
  document.body.append(img);
  trackedMedia.set(img, "image");
  visibleMedia.add(img);
  return img;
}

const badges = () => [...document.querySelectorAll(".imd-size-label")];

beforeEach(() => {
  document.body.innerHTML = "";
  trackedMedia.clear();
  setSettings({ ...DEFAULT_SETTINGS });
  document.elementsFromPoint = () => [...document.querySelectorAll("img")];
  vi.stubGlobal("requestAnimationFrame", (callback) => {
    callback(0);
    return 1;
  });
});

it("shows the image size badge by default", () => {
  expect(DEFAULT_SETTINGS.showSizeBadge).toBe(true);
  const img = trackImage();
  attachMediaSizeBadge(img);
  expect(badges()).toHaveLength(1);
  expect(badges()[0].textContent).toBe("1920×1080");
  expect(badges()[0].hidden).toBe(false);
});

it("does not create a badge while the setting is off", () => {
  setSettings({ ...DEFAULT_SETTINGS, showSizeBadge: false });
  const img = trackImage();
  attachMediaSizeBadge(img);
  expect(badges()).toHaveLength(0);
  expect(img._imdSizeLabel).toBeUndefined();
});

it("removes existing badges live and restores them when re-enabled", () => {
  const first = trackImage(800, 600);
  const second = trackImage(640, 480);
  attachMediaSizeBadge(first);
  attachMediaSizeBadge(second);
  expect(badges()).toHaveLength(2);

  settings.showSizeBadge = false;
  applySizeBadgeSetting();
  expect(badges()).toHaveLength(0);
  expect(first._imdSizeLabel).toBeUndefined();
  expect(first._imdSizeLabelCleanup).toBeUndefined();

  settings.showSizeBadge = true;
  applySizeBadgeSetting();
  expect(badges().map((badge) => badge.textContent)).toEqual(["800×600", "640×480"]);
  expect(first._imdSizeLabel.hidden).toBe(false);
  expect(first._imdSizeLabel.style.left).toBe("16px");
});

it("never creates duplicate badges and cleans up hover listeners", () => {
  const img = trackImage();
  const removeSpy = vi.spyOn(img, "removeEventListener");
  attachMediaSizeBadge(img);
  attachMediaSizeBadge(img);
  applySizeBadgeSetting();
  expect(badges()).toHaveLength(1);

  detachMediaSizeBadge(img);
  expect(badges()).toHaveLength(0);
  expect(removeSpy).toHaveBeenCalledWith("mouseenter", expect.any(Function));
  expect(removeSpy).toHaveBeenCalledWith("mouseleave", expect.any(Function));
});

it("skips videos so only images carry the size badge", () => {
  const video = document.createElement("video");
  document.body.append(video);
  trackedMedia.set(video, "video");
  applySizeBadgeSetting();
  expect(badges()).toHaveLength(0);
});
