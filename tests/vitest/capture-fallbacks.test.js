// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  waitForVideoMetadata: vi.fn(),
  waitForNextPresentedFrame: vi.fn(),
  ensurePresentedFrame: vi.fn(),
  drawVideoFrameToBlob: vi.fn(),
  captureVideoFrameFromSource: vi.fn(),
  captureFrameFromMediaProbe: vi.fn(),
  captureVideoFrameFromTab: vi.fn(),
  requestMediaSourceBlob: vi.fn(),
  readBlobAsDataUrl: vi.fn(),
}));

vi.mock("../../src/content/canvas-draw.js", () => ({
  waitForVideoMetadata: mocks.waitForVideoMetadata,
  waitForNextPresentedFrame: mocks.waitForNextPresentedFrame,
  ensurePresentedFrame: mocks.ensurePresentedFrame,
  drawVideoFrameToBlob: mocks.drawVideoFrameToBlob,
  isCanvasBlank: vi.fn(() => false),
}));
vi.mock("../../src/content/capture-sources.js", () => ({
  captureVideoFrameFromSource: mocks.captureVideoFrameFromSource,
  captureFrameFromMediaProbe: mocks.captureFrameFromMediaProbe,
  captureVideoFrameFromTab: mocks.captureVideoFrameFromTab,
}));
vi.mock("../../src/content/blob-store.js", () => ({
  requestMediaSourceBlob: mocks.requestMediaSourceBlob,
}));
vi.mock("../../src/shared/utils.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, readBlobAsDataUrl: mocks.readBlobAsDataUrl };
});

import {
  captureVideoFrame,
  captureVideoFrameBlobWithFallbacks,
} from "../../src/content/capture-core.js";
import { CAPTURE_BLOCK_EVENT, CAPTURE_UNBLOCK_EVENT } from "../../src/content/constants.js";
import { getVideoUrl } from "../../src/content/video-resolution.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import { setSettings } from "../../src/content/state.js";

function createVideo(overrides = {}) {
  return {
    currentSrc: "https://cdn.test/videos/clip.mp4",
    src: "https://cdn.test/videos/clip.mp4",
    videoWidth: 1280,
    videoHeight: 720,
    currentTime: 12.5,
    paused: false,
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    ...overrides,
  };
}

let createdUrls;
let revokedUrls;
let restoreUrlCreate;
let restoreUrlRevoke;

function stubUrlMethods() {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  createdUrls = [];
  revokedUrls = [];
  URL.createObjectURL = vi.fn((blob) => {
    const url = `blob:https://page.test/capture-${createdUrls.length + 1}`;
    createdUrls.push({ url, blob });
    return url;
  });
  URL.revokeObjectURL = vi.fn((url) => {
    revokedUrls.push(url);
  });
  restoreUrlCreate = () => {
    if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
    else delete URL.createObjectURL;
  };
  restoreUrlRevoke = () => {
    if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
    else delete URL.revokeObjectURL;
  };
}

beforeEach(() => {
  setSettings({ ...DEFAULT_SETTINGS });
  stubUrlMethods();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.waitForVideoMetadata.mockResolvedValue(true);
  mocks.waitForNextPresentedFrame.mockResolvedValue(undefined);
  mocks.ensurePresentedFrame.mockResolvedValue(undefined);
  mocks.requestMediaSourceBlob.mockResolvedValue(null);
  mocks.readBlobAsDataUrl.mockResolvedValue("data:image/png;base64,AAAA");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  restoreUrlCreate?.();
  restoreUrlRevoke?.();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("video frame capture fallback chain", () => {
  it("captures from the live element without pausing or seeking when playing", async () => {
    const liveBlob = new Blob(["live"], { type: "image/jpeg" });
    mocks.drawVideoFrameToBlob.mockResolvedValue(liveBlob);
    const video = createVideo({ paused: false });
    const blocked = [];
    const unblocked = [];
    const onBlock = (event) => blocked.push(event.detail.video);
    const onUnblock = (event) => unblocked.push(event.detail.video);
    window.addEventListener(CAPTURE_BLOCK_EVENT, onBlock);
    window.addEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);

    const result = await captureVideoFrameBlobWithFallbacks(video, "jpg");
    window.removeEventListener(CAPTURE_BLOCK_EVENT, onBlock);
    window.removeEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);

    expect(result).toBe(liveBlob);
    expect(mocks.waitForNextPresentedFrame).toHaveBeenCalledWith(video);
    expect(mocks.ensurePresentedFrame).not.toHaveBeenCalled();
    expect(mocks.drawVideoFrameToBlob).toHaveBeenCalledWith(video, "jpg");
    expect(mocks.captureVideoFrameFromSource).not.toHaveBeenCalled();
    expect(mocks.requestMediaSourceBlob).not.toHaveBeenCalled();
    expect(mocks.captureVideoFrameFromTab).not.toHaveBeenCalled();
    expect(blocked).toEqual([video]);
    expect(unblocked).toEqual([video]);
    expect(video.currentTime).toBe(12.5);
    expect(video.paused).toBe(false);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("waits for decoding when paused and retries draw failures", async () => {
    const liveBlob = new Blob(["live"], { type: "image/png" });
    mocks.drawVideoFrameToBlob
      .mockRejectedValueOnce(new Error("Blank frame."))
      .mockResolvedValueOnce(liveBlob);
    const video = createVideo({ paused: true });

    const result = await captureVideoFrameBlobWithFallbacks(video, "png");

    expect(result).toBe(liveBlob);
    expect(mocks.waitForNextPresentedFrame).not.toHaveBeenCalled();
    expect(mocks.ensurePresentedFrame).toHaveBeenNthCalledWith(1, video, false);
    expect(mocks.ensurePresentedFrame).toHaveBeenNthCalledWith(2, video, true);
    expect(mocks.drawVideoFrameToBlob).toHaveBeenCalledTimes(2);
    expect(mocks.captureVideoFrameFromSource).not.toHaveBeenCalled();
  });

  it("waits for metadata when video dimensions are missing and rejects if metadata never arrives", async () => {
    const video = createVideo({ videoWidth: 0, videoHeight: 0, paused: true });
    mocks.waitForVideoMetadata.mockResolvedValueOnce(false);
    mocks.captureVideoFrameFromSource.mockRejectedValue(new Error("No metadata source."));
    mocks.captureVideoFrameFromTab.mockResolvedValue(new Blob(["tab"], { type: "image/png" }));

    const result = await captureVideoFrameBlobWithFallbacks(video, "png");

    expect(mocks.waitForVideoMetadata).toHaveBeenCalledWith(video);
    expect(mocks.drawVideoFrameToBlob).not.toHaveBeenCalled();
    expect(result.type).toBe("image/png");
    // The block event is only emitted after metadata is ready.
    expect(mocks.ensurePresentedFrame).not.toHaveBeenCalled();
  });

  it("continues to the CORS source probe when live canvas capture fails", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Tainted canvas."));
    const sourceBlob = new Blob(["source"], { type: "image/jpeg" });
    mocks.captureVideoFrameFromSource.mockResolvedValue(sourceBlob);
    const video = createVideo({ currentSrc: "https://cdn.test/video.mp4", paused: false });

    const result = await captureVideoFrameBlobWithFallbacks(video, "jpg");

    expect(result).toBe(sourceBlob);
    expect(mocks.drawVideoFrameToBlob).toHaveBeenCalledTimes(3);
    expect(mocks.captureVideoFrameFromSource).toHaveBeenCalledWith(video, "jpg");
    expect(mocks.requestMediaSourceBlob).not.toHaveBeenCalled();
    expect(mocks.captureVideoFrameFromTab).not.toHaveBeenCalled();
  });

  it("skips the source probe for blob URLs and rebuilds MediaSource when segments exist", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Blank frame."));
    mocks.ensurePresentedFrame.mockRejectedValue(new Error("Still blank."));
    const mseBlob = new Blob(["segments"], { type: "video/mp4" });
    mocks.requestMediaSourceBlob.mockResolvedValue(mseBlob);
    const rebuiltBlob = new Blob(["rebuilt"], { type: "image/png" });
    mocks.captureFrameFromMediaProbe.mockResolvedValue(rebuiltBlob);
    const video = createVideo({ currentSrc: "blob:https://page.test/stream-id" });

    const result = await captureVideoFrameBlobWithFallbacks(video, "png");

    expect(result).toBe(rebuiltBlob);
    expect(mocks.captureVideoFrameFromSource).not.toHaveBeenCalled();
    expect(mocks.requestMediaSourceBlob).toHaveBeenCalledWith("blob:https://page.test/stream-id");
    expect(mocks.captureFrameFromMediaProbe).toHaveBeenCalledWith(video, mseBlob, "png");
    expect(mocks.captureVideoFrameFromTab).not.toHaveBeenCalled();
  });

  it("skips the MediaSource probe when no segments were recorded and screenshots the tab", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Blank frame."));
    mocks.ensurePresentedFrame.mockRejectedValue(new Error("Still blank."));
    mocks.requestMediaSourceBlob.mockResolvedValue(new Blob([], { type: "video/mp4" }));
    const tabBlob = new Blob(["tab"], { type: "image/png" });
    mocks.captureVideoFrameFromTab.mockResolvedValue(tabBlob);
    const video = createVideo({ currentSrc: "https://cdn.test/video.mp4" });
    mocks.captureVideoFrameFromSource.mockRejectedValue(new Error("Probe failed."));

    const result = await captureVideoFrameBlobWithFallbacks(video, "png");

    expect(result).toBe(tabBlob);
    expect(mocks.captureVideoFrameFromSource).toHaveBeenCalledWith(video, "png");
    expect(mocks.requestMediaSourceBlob).toHaveBeenCalledWith("https://cdn.test/video.mp4");
    expect(mocks.captureFrameFromMediaProbe).not.toHaveBeenCalled();
    expect(mocks.captureVideoFrameFromTab).toHaveBeenCalledWith(video, "png");
  });

  it("falls through to the tab screenshot when the rebuilt MediaSource probe fails", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Blank frame."));
    mocks.ensurePresentedFrame.mockRejectedValue(new Error("Still blank."));
    const mseBlob = new Blob(["segments"], { type: "video/mp4" });
    mocks.requestMediaSourceBlob.mockResolvedValue(mseBlob);
    mocks.captureFrameFromMediaProbe.mockRejectedValue(new Error("Probe failed."));
    const tabBlob = new Blob(["tab"], { type: "image/png" });
    mocks.captureVideoFrameFromTab.mockResolvedValue(tabBlob);
    const video = createVideo({ currentSrc: "data:video/mp4;base64,AAAA" });

    const result = await captureVideoFrameBlobWithFallbacks(video, "png");

    expect(result).toBe(tabBlob);
    expect(mocks.captureVideoFrameFromSource).not.toHaveBeenCalled();
    expect(mocks.captureFrameFromMediaProbe).toHaveBeenCalledWith(video, mseBlob, "png");
    expect(mocks.captureVideoFrameFromTab).toHaveBeenCalledWith(video, "png");
  });

  it("continues to the screenshot when retrieving captured segments rejects", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Tainted canvas"));
    mocks.captureVideoFrameFromSource.mockRejectedValue(new Error("CORS"));
    mocks.requestMediaSourceBlob.mockRejectedValue(new Error("Bridge disconnected"));
    const screenshot = new Blob(["frame"], { type: "image/webp" });
    mocks.captureVideoFrameFromTab.mockResolvedValue(screenshot);
    const video = createVideo();
    expect(await captureVideoFrameBlobWithFallbacks(video, "webp")).toBe(screenshot);
    expect(mocks.captureVideoFrameFromTab).toHaveBeenCalledWith(video, "webp");
  });

  it("propagates the last fallback error and still unblocks capture", async () => {
    mocks.drawVideoFrameToBlob.mockRejectedValue(new Error("Live failed."));
    mocks.ensurePresentedFrame.mockRejectedValue(new Error("Live failed."));
    mocks.captureVideoFrameFromSource.mockRejectedValue(new Error("Source failed."));
    mocks.captureVideoFrameFromTab.mockRejectedValue(new Error("Screenshot failed."));
    const video = createVideo();
    const unblocked = [];
    const onUnblock = (event) => unblocked.push(event.detail.video);
    window.addEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);

    await expect(captureVideoFrameBlobWithFallbacks(video, "png")).rejects.toThrow(
      "Screenshot failed.",
    );
    window.removeEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);
    expect(unblocked).toEqual([video]);
  });

  it("builds both a blob URL and a data URL when capturing a frame", async () => {
    const blob = new Blob(["frame"], { type: "image/png" });
    mocks.drawVideoFrameToBlob.mockResolvedValue(blob);
    mocks.readBlobAsDataUrl.mockResolvedValue("data:image/png;base64,RlJBTUU=");

    const result = await captureVideoFrame(createVideo());

    expect(createdUrls).toHaveLength(1);
    expect(createdUrls[0].blob).toBe(blob);
    expect(result).toEqual({
      blobUrl: createdUrls[0].url,
      dataUrl: "data:image/png;base64,RlJBTUU=",
    });
    expect(mocks.readBlobAsDataUrl).toHaveBeenCalledWith(blob);
  });

  it("falls back to the blob URL when converting the captured blob to a data URL fails", async () => {
    const blob = new Blob(["frame"], { type: "image/png" });
    mocks.drawVideoFrameToBlob.mockResolvedValue(blob);
    mocks.readBlobAsDataUrl.mockRejectedValue(new Error("FileReader failed."));

    const result = await captureVideoFrame(createVideo());

    expect(result).toEqual({
      blobUrl: createdUrls[0].url,
      dataUrl: createdUrls[0].url,
    });
  });

  it("keeps URL resolution stable for relative and blob sources", () => {
    expect(getVideoUrl(createVideo({ currentSrc: "blob:https://page.test/id" }))).toBe(
      "blob:https://page.test/id",
    );
    expect(getVideoUrl(createVideo({ currentSrc: "", src: "https://cdn.test/x.mp4" }))).toBe(
      "https://cdn.test/x.mp4",
    );
  });
});
