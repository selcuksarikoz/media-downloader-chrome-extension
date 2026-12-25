// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildCroppedImage,
  getCropFilename,
  getImageCropFormat,
} from "../../src/content/crop-export.js";

let canvasBehaviors = [];
let createdCanvases = [];
let restoreUrlCreate;
let restoreUrlRevoke;

function createFakeCanvas(behavior = {}) {
  const context = {
    drawImage: vi.fn(),
  };
  const canvas = {
    width: 0,
    height: 0,
    context,
    getContext: vi.fn(() => context),
    toBlobArgs: null,
    toBlob: vi.fn((callback, mimeType, quality) => {
      canvas.toBlobArgs = { callback, mimeType, quality };
      if (behavior.throws) throw behavior.throws;
      if (behavior.nullBlob) {
        callback(null);
        return;
      }
      callback(
        behavior.blob ||
          new Blob([behavior.text || "crop-bytes"], { type: mimeType || "image/png" }),
      );
    }),
  };
  return canvas;
}

function stubUrlMethods() {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  URL.createObjectURL = vi.fn(() => "blob:https://page.test/image-source");
  URL.revokeObjectURL = vi.fn();
  restoreUrlCreate = () => {
    if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
    else delete URL.createObjectURL;
  };
  restoreUrlRevoke = () => {
    if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
    else delete URL.revokeObjectURL;
  };
}

function installCanvasFactory() {
  const originalCreateElement = document.createElement.bind(document);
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

function createImage(naturalWidth = 1000, naturalHeight = 800) {
  return {
    naturalWidth,
    naturalHeight,
    width: naturalWidth,
    height: naturalHeight,
  };
}

class FakeLoadedImage {
  static instances = [];
  constructor() {
    this.decoding = "";
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this.onload = null;
    this.onerror = null;
    this._src = "";
    FakeLoadedImage.instances.push(this);
  }

  set src(value) {
    this._src = value;
    this.naturalWidth = 800;
    this.naturalHeight = 600;
    queueMicrotask(() => this.onload?.());
  }

  get src() {
    return this._src;
  }
}

function installBackgroundPort(portResponses) {
  const responses = [...portResponses];
  const posted = [];
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage(message, callback) {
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
            posted.push(message);
            listener?.(responses.shift() || { ok: false, error: "No response." });
          },
          disconnect() {},
        };
      },
    },
  });
  return posted;
}

beforeEach(() => {
  canvasBehaviors = [];
  createdCanvases = [];
  FakeLoadedImage.instances = [];
  stubUrlMethods();
  installCanvasFactory();
});

afterEach(() => {
  restoreUrlCreate?.();
  restoreUrlRevoke?.();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("crop format and filename helpers", () => {
  it("uses the configured capture format or mirrors the source image format", () => {
    expect(
      getImageCropFormat("https://cdn.test/a.png?token=1", {
        mimeType: "image/webp",
        extension: "webp",
        quality: 0.8,
      }),
    ).toEqual({ mimeType: "image/webp", extension: "webp", quality: 0.8 });

    expect(getImageCropFormat("https://cdn.test/a.png?token=1")).toEqual({
      mimeType: "image/png",
      extension: "png",
      quality: null,
    });
    expect(getImageCropFormat("https://cdn.test/a.webp")).toEqual({
      mimeType: "image/webp",
      extension: "webp",
      quality: 0.95,
    });
    expect(getImageCropFormat("https://cdn.test/a.jpeg?x=1")).toEqual({
      mimeType: "image/jpeg",
      extension: "jpg",
      quality: 0.95,
    });
    expect(getImageCropFormat("https://cdn.test/media/a4zVKPSc8gT")).toEqual({
      mimeType: "image/jpeg",
      extension: "jpg",
      quality: 0.95,
    });
    expect(getImageCropFormat("data:image/png;base64,AAAA")).toMatchObject({
      mimeType: "image/png",
      extension: "png",
    });
    expect(getImageCropFormat("not a valid url")).toEqual({
      mimeType: "image/jpeg",
      extension: "jpg",
      quality: 0.95,
    });
    expect(getImageCropFormat("https://cdn.test/a.jpg", { mimeType: "image/png" })).toEqual({
      mimeType: "image/png",
      extension: "jpg",
      quality: null,
    });
  });

  it("keeps the media's own basename for crop exports and falls back to a timestamp", () => {
    expect(getCropFilename("https://cdn.test/img/photo%20one.png?token=1", "jpg")).toBe(
      "photo_one.jpg",
    );
    expect(getCropFilename("https://cdn.test/img/a4zVKPSc8gT?token=1", "webp")).toBe(
      "a4zVKPSc8gT.webp",
    );
    expect(getCropFilename("https://cdn.test/img/", "png")).toMatch(/^image-\d+\.png$/);
    expect(getCropFilename("https://cdn.test/img/%E0%A4%A", "jpg")).toMatch(/^image-\d+\.jpg$/);

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-06T07:08:09.000Z"));
    const timestamp = Date.parse("2026-05-06T07:08:09.000Z");
    expect(getCropFilename("data:image/png;base64,AAAA", "png")).toBe(`image-${timestamp}.png`);
  });
});

describe("buildCroppedImage contract", () => {
  it("renders at original pixel resolution using a CORS-clean image without refetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const image = createImage(1000, 800);
    const outputBlob = new Blob(["cropped"], { type: "image/jpeg" });
    canvasBehaviors = [{ blob: outputBlob }];

    const result = await buildCroppedImage(
      image,
      "https://cdn.test/img/photo.png?token=1",
      { x: 0.1, y: 0.25, w: 0.5, h: 0.5 },
      { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
      true,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(createdCanvases).toHaveLength(1);
    const canvas = createdCanvases[0];
    expect(canvas.width).toBe(500);
    expect(canvas.height).toBe(400);
    expect(canvas.context.drawImage).toHaveBeenCalledWith(
      image,
      100,
      200,
      500,
      400,
      0,
      0,
      500,
      400,
    );
    expect(canvas.toBlobArgs.mimeType).toBe("image/jpeg");
    expect(canvas.toBlobArgs.quality).toBe(0.92);
    expect(result).toEqual({
      blob: outputBlob,
      filename: "photo.jpg",
      width: 500,
      height: 400,
    });
  });

  it("clamps the crop rectangle to the image bounds and never emits a zero-sized canvas", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const image = createImage(1000, 800);
    canvasBehaviors = [{ blob: new Blob(["edge"], { type: "image/png" }) }];

    const edge = await buildCroppedImage(
      image,
      "https://cdn.test/img/edge.png",
      { x: 0.98, y: 0.99, w: 0.5, h: 0.5 },
      { mimeType: "image/png", extension: "png" },
      true,
    );
    expect(createdCanvases[0].width).toBe(20);
    expect(createdCanvases[0].height).toBe(8);
    expect(createdCanvases[0].context.drawImage).toHaveBeenCalledWith(
      image,
      980,
      792,
      20,
      8,
      0,
      0,
      20,
      8,
    );
    expect(edge).toMatchObject({ width: 20, height: 8, filename: "edge.png" });

    createdCanvases = [];
    canvasBehaviors = [{ blob: new Blob(["tiny"], { type: "image/png" }) }];
    const tiny = await buildCroppedImage(
      image,
      "https://cdn.test/img/tiny.png",
      { x: 0, y: 0, w: 0, h: 0 },
      { mimeType: "image/png", extension: "png" },
      true,
    );
    expect(createdCanvases[0].width).toBe(1);
    expect(createdCanvases[0].height).toBe(1);
    expect(tiny).toMatchObject({ width: 1, height: 1 });
  });

  it("rejects when encoding fails or a protected canvas cannot be re-read", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const image = createImage();

    canvasBehaviors = [{ nullBlob: true }];
    await expect(
      buildCroppedImage(
        image,
        "https://cdn.test/a.png",
        { x: 0, y: 0, w: 0.5, h: 0.5 },
        { mimeType: "image/png", extension: "png" },
        true,
      ),
    ).rejects.toThrow("Cropped image could not be encoded.");

    createdCanvases = [];
    canvasBehaviors = [{ throws: new DOMException("Tainted", "SecurityError") }];
    await expect(
      buildCroppedImage(
        image,
        "https://cdn.test/a.jpg",
        { x: 0, y: 0, w: 0.5, h: 0.5 },
        { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
        true,
      ),
    ).rejects.toThrow("Protected (CORS) image cannot be re-read for cropping.");
  });

  it("fetches and decodes a clean copy when the on-screen image is tainted, then revokes its URL", async () => {
    const sourceBlob = new Blob(["clean-image"], { type: "image/webp" });
    const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => sourceBlob }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("Image", FakeLoadedImage);
    const canvasImage = createImage(1000, 800);
    canvasBehaviors = [{ blob: new Blob(["cropped"], { type: "image/jpeg" }) }];
    const url = "https://cdn.test/hotlink/photo.webp?token=1";

    const result = await buildCroppedImage(
      canvasImage,
      url,
      { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
      { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
      false,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(url);
    expect(URL.createObjectURL).toHaveBeenCalledWith(sourceBlob);
    expect(FakeLoadedImage.instances).toHaveLength(1);
    const loaded = FakeLoadedImage.instances[0];
    expect(loaded.decoding).toBe("async");
    expect(loaded.src).toBe("blob:https://page.test/image-source");
    expect(createdCanvases[0].width).toBe(400);
    expect(createdCanvases[0].height).toBe(300);
    expect(createdCanvases[0].context.drawImage).toHaveBeenCalledWith(
      loaded,
      400,
      300,
      400,
      300,
      0,
      0,
      400,
      300,
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:https://page.test/image-source");
    expect(result).toMatchObject({ filename: "photo.jpg", width: 400, height: 300 });
  });

  it("continues to the background fetch fallback when page fetches fail", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("Image", FakeLoadedImage);
    const posted = installBackgroundPort([{ ok: true, mimeType: "image/png", data: "AQID" }]);
    const url = "https://cdn.test/hotlink/blocked.png";
    canvasBehaviors = [{ blob: new Blob(["cropped"], { type: "image/png" }) }];

    const result = await buildCroppedImage(
      createImage(1000, 800),
      url,
      { x: 0, y: 0, w: 1, h: 1 },
      { mimeType: "image/png", extension: "png" },
      false,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(posted).toEqual([{ action: "fetchMedia", url }]);
    expect(result).toMatchObject({ filename: "blocked.png", width: 800, height: 600 });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:https://page.test/image-source");
  });

  it("rejects when no clean copy can be obtained for a tainted image", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    vi.stubGlobal("Image", FakeLoadedImage);
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage(message, callback) {
          callback?.({ ok: false, error: "Blocked by hotlink protection." });
        },
        connect() {
          throw new Error("Background unavailable.");
        },
      },
    });

    await expect(
      buildCroppedImage(
        createImage(),
        "https://cdn.test/hotlink/protected.jpg",
        { x: 0, y: 0, w: 0.5, h: 0.5 },
        { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 },
        false,
      ),
    ).rejects.toThrow();
    expect(createdCanvases).toHaveLength(0);
  });

  it("uses the configured extension even when the source image has a different format", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const outputBlob = new Blob(["webp-crop"], { type: "image/webp" });
    canvasBehaviors = [{ blob: outputBlob }];

    const result = await buildCroppedImage(
      createImage(400, 300),
      "https://cdn.test/img/source.png",
      { x: 0, y: 0, w: 0.5, h: 0.5 },
      { mimeType: "image/webp", extension: "webp", quality: 0.9 },
      true,
    );

    expect(createdCanvases[0].toBlobArgs.mimeType).toBe("image/webp");
    expect(createdCanvases[0].toBlobArgs.quality).toBe(0.9);
    expect(result.filename).toBe("source.webp");
    expect(result.blob).toBe(outputBlob);
  });
});
