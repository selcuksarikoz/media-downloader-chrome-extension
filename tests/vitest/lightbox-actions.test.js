// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  previewMedia: vi.fn(),
  downloadMedia: vi.fn(),
  buildCroppedImage: vi.fn(),
  downloadBlobFile: vi.fn(),
  copyImageToClipboard: vi.fn(),
  copyBlobToClipboard: vi.fn(),
  copyFrameToClipboard: vi.fn(),
  repositionOpenControls: vi.fn(),
  loadImageViaBackground: vi.fn(),
  readBlobAsDataUrl: vi.fn(),
}));

vi.mock("../../src/content/toast.js", () => ({ showToast: mocks.showToast }));
vi.mock("../../src/content/media-download.js", () => ({
  downloadMedia: mocks.downloadMedia,
  previewMedia: mocks.previewMedia,
}));
vi.mock("../../src/content/crop-export.js", () => ({
  buildCroppedImage: mocks.buildCroppedImage,
}));
vi.mock("../../src/content/blob-status.js", () => ({
  downloadBlobFile: mocks.downloadBlobFile,
}));
vi.mock("../../src/content/action-visibility.js", () => ({
  repositionOpenControls: mocks.repositionOpenControls,
}));
vi.mock("../../src/content/clipboard.js", () => ({
  copyImageToClipboard: mocks.copyImageToClipboard,
  copyBlobToClipboard: mocks.copyBlobToClipboard,
  copyFrameToClipboard: mocks.copyFrameToClipboard,
}));
vi.mock("../../src/content/lightbox-source.js", () => ({
  getImageFormatLabel: () => "JPG",
  loadImageViaBackground: mocks.loadImageViaBackground,
}));
vi.mock("../../src/shared/utils.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, readBlobAsDataUrl: mocks.readBlobAsDataUrl };
});

import { openLightbox } from "../../src/content/lightbox.js";
import { setLightboxOpen } from "../../src/content/state.js";

const SOURCE_URL = "https://cdn.test/img/photo.jpg";
const CROPPED_DATA_URL = "data:image/jpeg;base64,CROPPED";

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
  target.dispatchEvent(pointerEvent(type, coords));
}

async function openLoadedLightbox() {
  const media = document.createElement("img");
  media.alt = "Sample";
  const opened = await openLightbox(media, SOURCE_URL);
  expect(opened).toBe(true);

  const overlay = document.querySelector(".imd-lightbox-overlay");
  const img = overlay.querySelector(".imd-lightbox-image");
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: 1000 });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: 500 });
  Object.defineProperty(img, "complete", { configurable: true, value: true });
  img.dispatchEvent(new Event("load"));
  expect(overlay.querySelector(".imd-crop-overlay")).toBeTruthy();

  const stage = overlay.querySelector(".imd-lightbox-stage");
  stage.getBoundingClientRect = () => ({
    width: 1000,
    height: 500,
    left: 0,
    top: 0,
    right: 1000,
    bottom: 500,
  });
  const cropOverlay = stage.querySelector(".imd-crop-overlay");
  const cropRect = cropOverlay.querySelector(".imd-crop-rect");
  dispatchPointer(cropRect.querySelector(".imd-crop-h-se"), "pointerdown", {
    clientX: 1000,
    clientY: 500,
  });
  dispatchPointer(cropOverlay, "pointermove", { clientX: 500, clientY: 250 });
  dispatchPointer(cropOverlay, "pointerup", { clientX: 500, clientY: 250 });
  expect(cropRect.style.width).toBe("50%");
  expect(cropRect.style.height).toBe("50%");

  return { media, overlay, img };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.querySelectorAll(".imd-toast").forEach((el) => el.remove());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  Object.values(mocks).forEach((mock) => mock.mockReset());
  setLightboxOpen(false);
});

afterEach(() => {
  document.body.innerHTML = "";
  setLightboxOpen(false);
  vi.restoreAllMocks();
});

describe("lightbox preview and copy actions with crop", () => {
  it("previews the cropped region instead of the original image URL", async () => {
    const { img } = await openLoadedLightbox();
    const croppedBlob = new Blob(["cropped"], { type: "image/jpeg" });
    mocks.buildCroppedImage.mockResolvedValue({
      blob: croppedBlob,
      filename: "photo.jpg",
      width: 500,
      height: 250,
    });
    mocks.readBlobAsDataUrl.mockResolvedValue(CROPPED_DATA_URL);
    mocks.previewMedia.mockResolvedValue(undefined);

    document.querySelector(".imd-lightbox-actions .imd-preview-btn").click();

    await vi.waitFor(() => {
      expect(mocks.previewMedia).toHaveBeenCalledWith(img, CROPPED_DATA_URL);
    });
    expect(mocks.buildCroppedImage).toHaveBeenCalledWith(
      img,
      SOURCE_URL,
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
      false,
    );
    expect(mocks.readBlobAsDataUrl).toHaveBeenCalledWith(croppedBlob);
    expect(mocks.previewMedia).not.toHaveBeenCalledWith(expect.anything(), SOURCE_URL);
    expect(document.querySelector(".imd-lightbox-overlay")).toBeNull();
  });

  it("copies the cropped region when a crop is active", async () => {
    const { img, overlay } = await openLoadedLightbox();
    const croppedBlob = new Blob(["cropped"], { type: "image/jpeg" });
    mocks.buildCroppedImage.mockResolvedValue({
      blob: croppedBlob,
      filename: "photo.jpg",
      width: 500,
      height: 250,
    });
    mocks.copyBlobToClipboard.mockImplementation(async (blobPromise) => {
      expect(await blobPromise).toBe(croppedBlob);
      return "png";
    });

    document.querySelector(".imd-lightbox-actions .imd-copy-btn").click();

    await vi.waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith("Copied to clipboard (png).");
    });
    expect(mocks.buildCroppedImage).toHaveBeenCalledWith(
      img,
      SOURCE_URL,
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
      false,
    );
    expect(mocks.copyBlobToClipboard).toHaveBeenCalledTimes(1);
    expect(mocks.copyImageToClipboard).not.toHaveBeenCalled();
    expect(document.querySelector(".imd-lightbox-overlay")).toBe(overlay);
  });

  it("copies the original image through the preferred URL when crop is not active", async () => {
    const media = document.createElement("img");
    await openLightbox(media, SOURCE_URL);
    const overlay = document.querySelector(".imd-lightbox-overlay");
    const img = overlay.querySelector(".imd-lightbox-image");
    mocks.copyImageToClipboard.mockResolvedValue({ copiedType: "png" });

    document.querySelector(".imd-lightbox-actions .imd-copy-btn").click();

    await vi.waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith("Copied to clipboard (png).");
    });
    expect(mocks.copyImageToClipboard).toHaveBeenCalledWith(img, SOURCE_URL);
    expect(mocks.copyBlobToClipboard).not.toHaveBeenCalled();
    expect(mocks.buildCroppedImage).not.toHaveBeenCalled();
  });

  it("uses the frame clipboard path for the video capture lightbox", async () => {
    const video = document.createElement("video");
    await openLightbox(video, "data:image/webp;base64,FRAME");
    mocks.copyFrameToClipboard.mockResolvedValue({ copiedType: "webp + png" });

    document.querySelector(".imd-lightbox-actions .imd-copy-btn").click();

    await vi.waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith("Copied to clipboard (webp + png).");
    });
    expect(mocks.copyFrameToClipboard).toHaveBeenCalledWith(expect.any(Function));
    expect(mocks.copyImageToClipboard).not.toHaveBeenCalled();
  });

  it("keeps the lightbox open and re-enables preview when crop export fails", async () => {
    const { overlay } = await openLoadedLightbox();
    mocks.buildCroppedImage.mockRejectedValue(
      new Error("Protected (CORS) image cannot be re-read for cropping."),
    );
    const previewBtn = document.querySelector(".imd-lightbox-actions .imd-preview-btn");

    previewBtn.click();

    await vi.waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith(
        "Protected (CORS) image cannot be re-read for cropping.",
      );
    });
    expect(mocks.previewMedia).not.toHaveBeenCalled();
    expect(previewBtn.disabled).toBe(false);
    expect(document.querySelector(".imd-lightbox-overlay")).toBe(overlay);
  });

  it("downloads the original image via downloadMedia when crop has not been adjusted", async () => {
    const media = document.createElement("img");
    media.alt = "Sample";
    await openLightbox(media, SOURCE_URL);
    const overlay = document.querySelector(".imd-lightbox-overlay");
    const img = overlay.querySelector(".imd-lightbox-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 1000 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 500 });
    Object.defineProperty(img, "complete", { configurable: true, value: true });
    img.dispatchEvent(new Event("load"));
    mocks.downloadMedia.mockResolvedValue(undefined);

    document.querySelector(".imd-lightbox-actions .imd-down-btn").click();

    await vi.waitFor(() => {
      expect(mocks.downloadMedia).toHaveBeenCalledWith(media, SOURCE_URL);
    });
    expect(mocks.buildCroppedImage).not.toHaveBeenCalled();
    expect(mocks.downloadBlobFile).not.toHaveBeenCalled();
  });

  it("exports the cropped region on download when the crop handles were adjusted", async () => {
    await openLoadedLightbox();
    const croppedBlob = new Blob(["cropped"], { type: "image/jpeg" });
    mocks.buildCroppedImage.mockResolvedValue({
      blob: croppedBlob,
      filename: "photo.jpg",
      width: 500,
      height: 250,
    });
    mocks.downloadBlobFile.mockResolvedValue(true);

    document.querySelector(".imd-lightbox-actions .imd-down-btn").click();

    await vi.waitFor(() => {
      expect(mocks.downloadBlobFile).toHaveBeenCalledWith(croppedBlob, "photo.jpg", "", false);
    });
    expect(mocks.downloadMedia).not.toHaveBeenCalled();
  });

  it("passes the lightbox image element when downloading an uncropped captured video frame", async () => {
    const video = document.createElement("video");
    const frameBlobUrl = "blob:https://site.test/frame-1";
    await openLightbox(video, CROPPED_DATA_URL, frameBlobUrl);
    const overlay = document.querySelector(".imd-lightbox-overlay");
    const img = overlay.querySelector(".imd-lightbox-image");
    mocks.downloadMedia.mockResolvedValue(undefined);

    document.querySelector(".imd-lightbox-actions .imd-down-btn").click();

    await vi.waitFor(() => {
      expect(mocks.downloadMedia).toHaveBeenCalledWith(img, frameBlobUrl);
    });
  });
});
