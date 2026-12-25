// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { copyImageToClipboard, copyVideoFrameToClipboard } from "../../src/content/clipboard.js";
import { CAPTURE_BLOCK_EVENT, CAPTURE_UNBLOCK_EVENT } from "../../src/content/constants.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import { setSettings, settings } from "../../src/content/state.js";

let canvasBehaviors = [];
let createdCanvases = [];
let originalClipboardDescriptor;
let originalCreateImageBitmap;
let originalCreateElement;

function createFakeCanvas(behavior = {}) {
  const context = {
    imageSmoothingEnabled: true,
    drawImage: vi.fn(),
    getImageData: vi.fn(behavior.getImageData || (() => ({ data: [120, 60, 30, 255] }))),
  };
  const canvas = {
    width: 0,
    height: 0,
    context,
    contextCalls: [],
    toBlobArgs: null,
    getContext: vi.fn((type, options) => {
      canvas.contextCalls.push({ type, options });
      return context;
    }),
    toBlob: vi.fn((callback, mimeType, quality) => {
      canvas.toBlobArgs = { callback, mimeType, quality };
      if (behavior.toBlob) {
        behavior.toBlob(canvas, callback, mimeType, quality);
        return;
      }
      if (behavior.nullBlob) {
        callback(null);
        return;
      }
      const blob =
        behavior.blob ||
        new Blob([behavior.text || "converted-png"], { type: mimeType || "image/png" });
      callback(blob);
    }),
  };
  return canvas;
}

function installCanvasFactory() {
  originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tagName) => {
    if (String(tagName).toLowerCase() === "canvas") {
      const behavior = canvasBehaviors[createdCanvases.length] || canvasBehaviors.at(-1) || {};
      const canvas = createFakeCanvas(behavior);
      createdCanvases.push(canvas);
      return canvas;
    }
    return originalCreateElement(tagName);
  });
}

function installClipboard(write = vi.fn(async () => {})) {
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { write },
  });
  return write;
}

function installClipboardItem({ supports } = {}) {
  class FakeClipboardItem {
    constructor(items) {
      this.items = items;
      this.types = Object.keys(items);
    }
  }
  if (supports) FakeClipboardItem.supports = supports;
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  return FakeClipboardItem;
}

function installBitmapFactory(implementation) {
  originalCreateImageBitmap = globalThis.createImageBitmap;
  const bitmap = {
    width: 1600,
    height: 900,
    close: vi.fn(),
  };
  const createImageBitmap = vi.fn(implementation || (async () => bitmap));
  vi.stubGlobal("createImageBitmap", createImageBitmap);
  return { createImageBitmap, bitmap };
}

function createImage(attributes = {}, options = {}) {
  return {
    tagName: "IMG",
    dataset: {},
    src: options.src || "",
    currentSrc: options.currentSrc || options.src || "",
    naturalWidth: options.naturalWidth || 800,
    width: options.naturalWidth || 800,
    clientWidth: options.naturalWidth || 800,
    parentElement: null,
    closest: () => null,
    getAttribute: (name) => attributes[name] ?? null,
  };
}

function createVideo(options = {}) {
  return {
    tagName: "VIDEO",
    isConnected: true,
    dataset: { imdCaptureId: "copy-video-1" },
    currentSrc: options.currentSrc || "https://cdn.test/videos/clip.mp4",
    src: options.currentSrc || "https://cdn.test/videos/clip.mp4",
    currentTime: options.currentTime ?? 12.5,
    paused: options.paused ?? true,
    loop: options.loop ?? false,
    duration: 60,
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 4,
    querySelectorAll: () => [],
    closest: () => null,
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

function resetSettings() {
  setSettings({ ...DEFAULT_SETTINGS });
}

beforeEach(() => {
  resetSettings();
  canvasBehaviors = [];
  createdCanvases = [];
  installCanvasFactory();
});

afterEach(() => {
  vi.clearAllTimers();
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
  } else {
    delete navigator.clipboard;
  }
  if (originalCreateImageBitmap === undefined) {
    delete globalThis.createImageBitmap;
  } else {
    globalThis.createImageBitmap = originalCreateImageBitmap;
  }
  originalClipboardDescriptor = undefined;
  originalCreateImageBitmap = undefined;
});

describe("copy image to clipboard contract", () => {
  it("copies the highest-resolution image, re-encodes it as PNG, and performs no other action", async () => {
    const image = createImage(
      {
        srcset: "https://cdn.test/img/small.jpg 800w, https://cdn.test/img/full.jpg 1600w",
      },
      {
        src: "https://cdn.test/img/small.jpg",
        currentSrc: "https://cdn.test/img/small.jpg",
      },
    );
    const sourceBlob = new Blob(["jpeg-bytes"], { type: "image/jpeg" });
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => sourceBlob }));
    vi.stubGlobal("fetch", fetchMock);
    const write = installClipboard();
    const FakeClipboardItem = installClipboardItem();
    const { createImageBitmap, bitmap } = installBitmapFactory();
    canvasBehaviors = [{ text: "png-bytes", blob: new Blob(["png-bytes"], { type: "image/png" }) }];
    const downloads = vi.fn();
    const sendMessage = vi.fn();
    const tabCreate = vi.fn();
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.stubGlobal("chrome", {
      runtime: { sendMessage },
      downloads: { download: downloads },
      tabs: { create: tabCreate },
    });

    const result = await copyImageToClipboard(image);

    expect(result).toEqual({ copiedType: "png" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://cdn.test/img/full.jpg");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
    expect(createImageBitmap).toHaveBeenCalledWith(sourceBlob);
    expect(createdCanvases).toHaveLength(1);
    const canvas = createdCanvases[0];
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(900);
    expect(canvas.context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(canvas.toBlobArgs.mimeType).toBe("image/png");
    expect(write).toHaveBeenCalledTimes(1);
    const items = write.mock.calls[0][0];
    expect(items).toHaveLength(1);
    expect(items[0]).toBeInstanceOf(FakeClipboardItem);
    const writtenBlob = items[0].items["image/png"];
    expect(writtenBlob).toBeInstanceOf(Blob);
    expect(await writtenBlob.text()).toBe("png-bytes");
    expect(downloads).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(tabCreate).not.toHaveBeenCalled();
    expect(anchorClick).not.toHaveBeenCalled();
    expect(bitmap.width).toBe(1600);
  });

  it("falls back to the worker media port when page fetches are blocked", async () => {
    const image = createImage(
      { srcset: "https://cdn.test/img/blocked.png 1000w" },
      { src: "https://cdn.test/img/blocked.png" },
    );
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const write = installClipboard();
    installClipboardItem();
    installBitmapFactory();
    canvasBehaviors = [{ text: "converted", blob: new Blob(["converted"], { type: "image/png" }) }];
    const messages = [];
    const portMessages = [];
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage(message, callback) {
          messages.push(message.action);
          callback?.({ ok: true });
        },
        connect() {
          let listener;
          return {
            onMessage: {
              addListener(fn) {
                listener = fn;
              },
            },
            onDisconnect: { addListener() {} },
            postMessage(message) {
              portMessages.push(message);
              listener?.({ ok: true, mimeType: "image/png", data: "AQID" });
            },
            disconnect() {},
          };
        },
      },
    });

    const result = await copyImageToClipboard(image);

    expect(result).toEqual({ copiedType: "png" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(messages).toEqual(["prepareCorsFetch", "releaseCorsFetch"]);
    expect(portMessages).toEqual([
      { action: "fetchMedia", url: "https://cdn.test/img/blocked.png" },
    ]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("rejects when the clipboard API is unavailable without attempting an encode", async () => {
    const image = createImage(
      { srcset: "https://cdn.test/img/a.png 1000w" },
      { src: "https://cdn.test/img/a.png" },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["a"]) })),
    );
    installClipboardItem();
    installBitmapFactory();
    originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });

    await expect(copyImageToClipboard(image)).rejects.toThrow(
      "Clipboard is not available on this page (an HTTPS page is required).",
    );
    expect(createdCanvases).toHaveLength(0);
  });

  it("rejects when PNG conversion fails or decoding fails", async () => {
    const image = createImage(
      { srcset: "https://cdn.test/img/b.png 1000w" },
      { src: "https://cdn.test/img/b.png" },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["b"]) })),
    );
    const write = installClipboard();
    installClipboardItem();
    installBitmapFactory();
    canvasBehaviors = [{ nullBlob: true }];

    await expect(copyImageToClipboard(image)).rejects.toThrow("PNG conversion failed.");
    expect(write).not.toHaveBeenCalled();

    createdCanvases = [];
    canvasBehaviors = [];
    installBitmapFactory(async () => {
      throw new Error("Decode failed.");
    });
    await expect(copyImageToClipboard(image)).rejects.toThrow("Decode failed.");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("copy video frame contract", () => {
  it("captures the current frame, falls back to a clipboard-supported format, and writes PNG", async () => {
    settings.captureType = "jpg";
    const video = createVideo();
    const write = installClipboard();
    installClipboardItem({ supports: vi.fn((type) => type === "image/png") });
    const { createImageBitmap, bitmap } = installBitmapFactory();
    const captureBlob = new Blob(["captured-png"], { type: "image/png" });
    const convertedBlob = new Blob(["converted-png"], { type: "image/png" });
    canvasBehaviors = [{ blob: captureBlob }, { blob: convertedBlob }];
    const blockEvents = [];
    const unblockEvents = [];
    const onBlock = (event) => blockEvents.push(event.detail.video);
    const onUnblock = (event) => unblockEvents.push(event.detail.video);
    window.addEventListener(CAPTURE_BLOCK_EVENT, onBlock);
    window.addEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);
    const downloads = vi.fn();
    vi.stubGlobal("chrome", { downloads: { download: downloads }, runtime: {} });

    const result = await copyVideoFrameToClipboard(video);
    window.removeEventListener(CAPTURE_BLOCK_EVENT, onBlock);
    window.removeEventListener(CAPTURE_UNBLOCK_EVENT, onUnblock);

    expect(result).toEqual({ copiedType: "png" });
    expect(createdCanvases).toHaveLength(2);
    const captureCanvas = createdCanvases[0];
    expect(captureCanvas.width).toBe(1280);
    expect(captureCanvas.height).toBe(720);
    expect(captureCanvas.getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
    expect(captureCanvas.context.imageSmoothingEnabled).toBe(false);
    expect(captureCanvas.context.drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 720);
    expect(captureCanvas.toBlobArgs.mimeType).toBe("image/png");
    expect(captureCanvas.toBlobArgs.quality).toBeUndefined();
    expect(createImageBitmap).toHaveBeenCalledWith(captureBlob);
    const conversionCanvas = createdCanvases[1];
    expect(conversionCanvas.context.drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    const item = write.mock.calls[0][0][0];
    expect(item.items["image/png"]).toBe(convertedBlob);
    expect(blockEvents).toEqual([video]);
    expect(unblockEvents).toEqual([video]);
    expect(video.currentTime).toBe(12.5);
    expect(video.paused).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.load).not.toHaveBeenCalled();
    expect(downloads).not.toHaveBeenCalled();
  });

  it("captures in the configured format when clipboard supports it", async () => {
    settings.captureType = "jpg";
    const video = createVideo({ currentTime: 3.25, paused: false, loop: true });
    const write = installClipboard();
    installClipboardItem({ supports: vi.fn(() => true) });
    installBitmapFactory();
    const captureBlob = new Blob(["captured-jpg"], { type: "image/jpeg" });
    canvasBehaviors = [
      { blob: captureBlob },
      { blob: new Blob(["converted"], { type: "image/png" }) },
    ];

    const result = await copyVideoFrameToClipboard(video);

    expect(result).toEqual({ copiedType: "png" });
    expect(createdCanvases[0].toBlobArgs).toMatchObject({
      mimeType: "image/jpeg",
      quality: 0.92,
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(3.25);
    expect(video.paused).toBe(false);
    expect(video.loop).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("uses PNG capture when the configured format has no clipboard support", async () => {
    settings.captureType = "webp";
    const video = createVideo();
    const write = installClipboard();
    const supports = vi.fn((type) => type !== "image/webp");
    installClipboardItem({ supports });
    installBitmapFactory();
    canvasBehaviors = [
      { blob: new Blob(["captured-png"], { type: "image/png" }) },
      { blob: new Blob(["converted"], { type: "image/png" }) },
    ];

    await copyVideoFrameToClipboard(video);

    expect(supports).toHaveBeenCalledWith("image/webp");
    expect(createdCanvases[0].toBlobArgs.mimeType).toBe("image/png");
    expect(createdCanvases[0].toBlobArgs.quality).toBeUndefined();
    expect(write).toHaveBeenCalledTimes(1);
  });
});
