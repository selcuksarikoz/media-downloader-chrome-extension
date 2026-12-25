// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  buildCroppedImage: vi.fn(),
  downloadBlobFile: vi.fn(),
}));

vi.mock("../../src/content/toast.js", () => ({ showToast: mocks.showToast }));
vi.mock("../../src/content/crop-export.js", () => ({
  buildCroppedImage: mocks.buildCroppedImage,
}));
vi.mock("../../src/content/blob-status.js", () => ({
  downloadBlobFile: mocks.downloadBlobFile,
}));

import { createLightboxCropController } from "../../src/content/crop-overlay.js";
import { MIN_CROP_SIZE_PX } from "../../src/content/constants.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import { setSettings, settings } from "../../src/content/state.js";

function createFixture(overrides = {}) {
  const stage = document.createElement("div");
  const img = {
    complete: true,
    naturalWidth: 1000,
    naturalHeight: 500,
    ...overrides.img,
  };
  const cropBtn = document.createElement("button");
  cropBtn.textContent = "Crop";
  const infoEl = document.createElement("div");
  infoEl.textContent = "Base info";
  const exitZoom = vi.fn();
  const toggleZoom = vi.fn();
  const close = vi.fn();
  const getBaseInfo = vi.fn(() => "Base info");

  const controller = createLightboxCropController({
    stage,
    img,
    cropBtn,
    infoEl,
    getBaseInfo,
    exitZoom,
    toggleZoom,
    resolvedUrl: overrides.resolvedUrl || "https://cdn.test/img/resolved.png",
    mediaUrl: overrides.mediaUrl,
    isCorsClean: overrides.isCorsClean || (() => true),
    close,
  });

  return {
    stage,
    img,
    cropBtn,
    infoEl,
    exitZoom,
    toggleZoom,
    close,
    getBaseInfo,
    controller,
  };
}

function pointerEvent(type, { clientX = 0, clientY = 0, pointerId = 1 } = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  return event;
}

function dispatchPointer(target, type, coords) {
  const event = pointerEvent(type, coords);
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  setSettings({ ...DEFAULT_SETTINGS });
  mocks.showToast.mockClear();
  mocks.buildCroppedImage.mockReset();
  mocks.downloadBlobFile.mockReset();
  document.body.innerHTML = "";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("lightbox crop overlay controller", () => {
  it("refuses to start until the image finishes loading", () => {
    const fixture = createFixture({ img: { complete: false, naturalWidth: 0 } });

    fixture.controller.start();

    expect(fixture.controller.isActive()).toBe(false);
    expect(fixture.exitZoom).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith("Wait for the image to finish loading.");
    expect(fixture.stage.querySelector(".imd-crop-overlay")).toBeNull();
  });

  it("starts covering the whole image, exits zoom, and renders the initial info", () => {
    const fixture = createFixture();

    fixture.controller.start();

    expect(fixture.controller.isActive()).toBe(true);
    expect(fixture.exitZoom).toHaveBeenCalledTimes(1);
    expect(fixture.cropBtn.classList.contains("imd-active")).toBe(true);
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    expect(overlay).toBeTruthy();
    const rect = overlay.querySelector(".imd-crop-rect");
    expect(rect.style.left).toBe("0%");
    expect(rect.style.top).toBe("0%");
    expect(rect.style.width).toBe("100%");
    expect(rect.style.height).toBe("100%");
    expect(fixture.infoEl.textContent).toBe("Crop · 1000 × 500 px");
  });

  it("toggles crop mode from the crop button and restores the base info on cancel", () => {
    const fixture = createFixture();

    fixture.cropBtn.click();
    expect(fixture.controller.isActive()).toBe(true);

    fixture.cropBtn.click();
    expect(fixture.controller.isActive()).toBe(false);
    expect(fixture.cropBtn.classList.contains("imd-active")).toBe(false);
    expect(fixture.stage.querySelector(".imd-crop-overlay")).toBeNull();
    expect(fixture.infoEl.textContent).toBe("Base info");
    expect(fixture.getBaseInfo).toHaveBeenCalled();
  });

  it("hides and shows an existing overlay without cancelling crop mode", () => {
    const fixture = createFixture();
    fixture.controller.start();
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");

    fixture.controller.hideOverlay();
    expect(overlay.style.display).toBe("none");
    expect(fixture.controller.isActive()).toBe(true);

    fixture.controller.showOverlay();
    expect(overlay.style.display).toBe("");
    expect(fixture.controller.isActive()).toBe(true);
  });

  it("cancels crop mode when the dimmed mask is clicked", () => {
    const fixture = createFixture();
    fixture.controller.start();
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const mask = overlay.querySelector(".imd-crop-mask");

    dispatchPointer(mask, "pointerdown", { clientX: 10, clientY: 10 });

    expect(fixture.controller.isActive()).toBe(false);
    expect(fixture.stage.querySelector(".imd-crop-overlay")).toBeNull();
  });

  it("moves the crop rectangle and clamps it inside the image bounds", () => {
    const fixture = createFixture();
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 500,
      height: 250,
      left: 0,
      top: 0,
      right: 500,
      bottom: 250,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");

    // Shrink first via the bottom-right handle to 50% x 50%.
    dispatchPointer(rect.querySelector(".imd-crop-h-se"), "pointerdown", {
      clientX: 500,
      clientY: 250,
    });
    dispatchPointer(overlay, "pointermove", { clientX: 250, clientY: 125 });
    dispatchPointer(overlay, "pointerup", { clientX: 250, clientY: 125 });
    expect(rect.style.width).toBe("50%");
    expect(rect.style.height).toBe("50%");
    expect(fixture.infoEl.textContent).toBe("Crop · 500 × 250 px");
    expect(fixture.toggleZoom).not.toHaveBeenCalled();

    // Move far beyond the bottom-right edge; it must clamp at x=50%, y=50%.
    dispatchPointer(rect, "pointerdown", { clientX: 50, clientY: 50 });
    dispatchPointer(overlay, "pointermove", { clientX: 1000, clientY: 1000 });
    const moved = new MouseEvent("pointermove", {
      bubbles: true,
      cancelable: true,
      clientX: 1000,
      clientY: 1000,
    });
    Object.defineProperty(moved, "pointerId", { value: 1 });
    overlay.dispatchEvent(moved);
    expect(rect.style.left).toBe("50%");
    expect(rect.style.top).toBe("50%");

    // Move far above/left; must clamp at 0%.
    dispatchPointer(overlay, "pointermove", { clientX: -1000, clientY: -1000 });
    expect(rect.style.left).toBe("0%");
    expect(rect.style.top).toBe("0%");
    dispatchPointer(overlay, "pointerup", { clientX: -1000, clientY: -1000 });
    expect(fixture.toggleZoom).not.toHaveBeenCalled();
  });

  it("clamps resizing handles to the minimum crop size", () => {
    const fixture = createFixture();
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 1000,
      height: 500,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");

    // Drag the east handle far left and south handle far up.
    dispatchPointer(rect.querySelector(".imd-crop-h-e"), "pointerdown", {
      clientX: 1000,
      clientY: 250,
    });
    dispatchPointer(overlay, "pointermove", { clientX: -5000, clientY: 0 });
    dispatchPointer(rect.querySelector(".imd-crop-h-s"), "pointerdown", {
      clientX: 500,
      clientY: 500,
    });
    dispatchPointer(overlay, "pointermove", { clientX: 0, clientY: -5000 });
    dispatchPointer(overlay, "pointerup", { clientX: 0, clientY: -5000 });

    expect(rect.style.width).toBe(`${(MIN_CROP_SIZE_PX / 1000) * 100}%`);
    expect(rect.style.height).toBe(`${(MIN_CROP_SIZE_PX / 500) * 100}%`);
    expect(fixture.infoEl.textContent).toBe(`Crop · ${MIN_CROP_SIZE_PX} × ${MIN_CROP_SIZE_PX} px`);

    // Drag the north-west handle right/down past the south-east corner.
    dispatchPointer(rect.querySelector(".imd-crop-h-nw"), "pointerdown", {
      clientX: 0,
      clientY: 0,
    });
    dispatchPointer(overlay, "pointermove", { clientX: 5000, clientY: 5000 });
    dispatchPointer(overlay, "pointerup", { clientX: 5000, clientY: 5000 });
    expect(rect.style.width).toBe(`${(MIN_CROP_SIZE_PX / 1000) * 100}%`);
    expect(rect.style.height).toBe(`${(MIN_CROP_SIZE_PX / 500) * 100}%`);
  });

  it("toggles zoom on a plain click but not after a drag or from a resize handle", () => {
    const fixture = createFixture();
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 1000,
      height: 500,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");

    // Plain click: pointerdown/up without movement.
    dispatchPointer(rect, "pointerdown", { clientX: 100, clientY: 100 });
    dispatchPointer(overlay, "pointerup", { clientX: 102, clientY: 102 });
    expect(fixture.toggleZoom).toHaveBeenCalledTimes(1);
    expect(fixture.toggleZoom).toHaveBeenCalledWith({ clientX: 102, clientY: 102 });

    // A move beyond the 5px threshold suppresses the zoom toggle.
    dispatchPointer(rect, "pointerdown", { clientX: 100, clientY: 100 });
    dispatchPointer(overlay, "pointermove", { clientX: 120, clientY: 120 });
    dispatchPointer(overlay, "pointerup", { clientX: 120, clientY: 120 });
    expect(fixture.toggleZoom).toHaveBeenCalledTimes(1);

    // Resize handles never toggle zoom even without movement.
    dispatchPointer(rect.querySelector(".imd-crop-h-n"), "pointerdown", {
      clientX: 100,
      clientY: 100,
    });
    dispatchPointer(overlay, "pointerup", { clientX: 100, clientY: 100 });
    expect(fixture.toggleZoom).toHaveBeenCalledTimes(1);

    // A click on the rect without a prior pointerdown does nothing.
    dispatchPointer(overlay, "pointerup", { clientX: 50, clientY: 50 });
    expect(fixture.toggleZoom).toHaveBeenCalledTimes(1);
  });

  it("ignores moves when the stage has zero size and before any drag starts", () => {
    const fixture = createFixture();
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 0,
      height: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");

    dispatchPointer(overlay, "pointermove", { clientX: 10, clientY: 10 });
    expect(rect.style.width).toBe("100%");

    dispatchPointer(rect, "pointerdown", { clientX: 10, clientY: 10 });
    dispatchPointer(overlay, "pointermove", { clientX: 200, clientY: 200 });
    expect(rect.style.width).toBe("100%");
    expect(rect.style.left).toBe("0%");
    dispatchPointer(overlay, "pointercancel", { clientX: 200, clientY: 200 });
    expect(fixture.toggleZoom).not.toHaveBeenCalled();
  });

  it("builds the selected crop without downloading, toasting, or closing", async () => {
    settings.captureType = "png";
    const fixture = createFixture({
      resolvedUrl: "https://cdn.test/img/preview.png",
      isCorsClean: () => true,
    });
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 1000,
      height: 500,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");
    dispatchPointer(rect.querySelector(".imd-crop-h-se"), "pointerdown", {
      clientX: 1000,
      clientY: 500,
    });
    dispatchPointer(overlay, "pointermove", { clientX: 250, clientY: 250 });
    dispatchPointer(overlay, "pointerup", { clientX: 250, clientY: 250 });

    const blob = new Blob(["cropped"], { type: "image/png" });
    const cropped = { blob, filename: "preview.png", width: 250, height: 250 };
    mocks.buildCroppedImage.mockResolvedValue(cropped);

    await expect(fixture.controller.exportImage()).resolves.toEqual(cropped);

    expect(mocks.buildCroppedImage).toHaveBeenCalledWith(
      fixture.img,
      "https://cdn.test/img/preview.png",
      { x: 0, y: 0, w: 0.25, h: 0.5 },
      { mimeType: "image/png", extension: "png" },
      true,
    );
    expect(mocks.downloadBlobFile).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(fixture.close).not.toHaveBeenCalled();
  });

  it("exports the selected crop at original resolution, downloads it, toasts, and closes", async () => {
    settings.captureType = "webp";
    settings.downloadFolder = "Crops";
    settings.showSaveAs = true;
    const fixture = createFixture({
      mediaUrl: "https://cdn.test/img/original.png?token=1",
      resolvedUrl: "https://cdn.test/img/resolved.png",
      isCorsClean: () => false,
    });
    fixture.controller.start();
    fixture.stage.getBoundingClientRect = () => ({
      width: 1000,
      height: 500,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 500,
    });
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");
    const rect = overlay.querySelector(".imd-crop-rect");
    // Crop to top-left 50% x 50%.
    dispatchPointer(rect.querySelector(".imd-crop-h-se"), "pointerdown", {
      clientX: 1000,
      clientY: 500,
    });
    dispatchPointer(overlay, "pointermove", { clientX: 500, clientY: 250 });
    dispatchPointer(overlay, "pointerup", { clientX: 500, clientY: 250 });

    const blob = new Blob(["cropped"], { type: "image/webp" });
    mocks.buildCroppedImage.mockResolvedValue({
      blob,
      filename: "original.webp",
      width: 500,
      height: 250,
    });
    mocks.downloadBlobFile.mockResolvedValue(undefined);

    await fixture.controller.save();

    expect(mocks.buildCroppedImage).toHaveBeenCalledWith(
      fixture.img,
      "https://cdn.test/img/original.png?token=1",
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { mimeType: "image/webp", extension: "webp", quality: 0.92 },
      false,
    );
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(blob, "original.webp", "Crops", true);
    expect(mocks.showToast).toHaveBeenCalledWith("Crop saved · 500 × 250 px");
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });

  it("falls back to the resolved URL and configured capture format when no media URL is supplied", async () => {
    settings.captureType = "jpg";
    settings.showSaveAs = false;
    const fixture = createFixture({
      resolvedUrl: "https://cdn.test/img/resolved.png",
      isCorsClean: () => true,
    });
    fixture.controller.start();
    const blob = new Blob(["cropped"], { type: "image/jpeg" });
    mocks.buildCroppedImage.mockResolvedValue({
      blob,
      filename: "resolved.jpg",
      width: 1000,
      height: 500,
    });

    await fixture.controller.save();

    expect(mocks.buildCroppedImage).toHaveBeenCalledWith(
      fixture.img,
      "https://cdn.test/img/resolved.png",
      { x: 0, y: 0, w: 1, h: 1 },
      { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
      true,
    );
    expect(mocks.downloadBlobFile).toHaveBeenCalledWith(blob, "resolved.jpg", "", false);
    expect(mocks.showToast).toHaveBeenCalledWith("Crop saved · 1000 × 500 px");
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });

  it("reports crop export errors without closing the lightbox", async () => {
    const fixture = createFixture();
    fixture.controller.start();
    mocks.buildCroppedImage.mockRejectedValue(
      new Error("Protected (CORS) image cannot be re-read for cropping."),
    );

    await fixture.controller.save();

    expect(console.error).toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith(
      "Crop failed: Protected (CORS) image cannot be re-read for cropping.",
    );
    expect(mocks.downloadBlobFile).not.toHaveBeenCalled();
    expect(fixture.close).not.toHaveBeenCalled();
  });

  it("reports a generic crop failure when the rejection has no message", async () => {
    const fixture = createFixture();
    fixture.controller.start();
    mocks.buildCroppedImage.mockRejectedValue({});

    await fixture.controller.save();

    expect(mocks.showToast).toHaveBeenCalledWith("Crop failed: Unknown error");
    expect(fixture.close).not.toHaveBeenCalled();
  });

  it("keeps the overlay hidden after save closes over it and can restart cleanly", () => {
    const fixture = createFixture();
    fixture.controller.start();
    const overlay = fixture.stage.querySelector(".imd-crop-overlay");

    fixture.controller.hideOverlay();
    expect(overlay.style.display).toBe("none");

    fixture.controller.cancel();
    expect(fixture.stage.querySelector(".imd-crop-overlay")).toBeNull();
    fixture.controller.start();
    const restarted = fixture.stage.querySelector(".imd-crop-overlay");
    expect(restarted).toBe(overlay);
    expect(restarted.style.display).toBe("");
    expect(fixture.infoEl.textContent).toBe("Crop · 1000 × 500 px");
  });
});
