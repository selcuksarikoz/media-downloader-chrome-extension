// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/content/toast.js", () => ({ showToast: vi.fn() }));

import { showToast } from "../../src/content/toast.js";
import { downloadMedia } from "../../src/content/media-download.js";
import { downloadBlobFile } from "../../src/content/blob-status.js";
import {
  ACTIVE_DOWNLOAD_STATES,
  BLOB_DOWNLOAD_EVENT,
  PAGE_MEDIA_DOWNLOAD_EVENT,
  STOP_ICON,
  TRIM_ICON,
} from "../../src/content/constants.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import {
  activeBlobJobIds,
  activeDirectDownloadIds,
  blobDownloadPanels,
  blobDownloadRequests,
  blobDownloadStack,
  blobJobIntent,
  canceledBlobJobs,
  finalizingBlobJobIds,
  mediaControls,
  pendingVideoActionIds,
  setBlobDownloadStack,
  setBlobStorePort,
  setContextMenuEl,
  setContextMenuMedia,
  setSettings,
  settings,
  videoTrimRecordings,
} from "../../src/content/state.js";

const createdUrls = [];
let restoreUrlCreate;
let restoreUrlRevoke;

function stubUrlObjectMethods() {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  URL.createObjectURL = vi.fn((blob) => {
    const url = `blob:https://page.test/${createdUrls.length + 1}`;
    createdUrls.push({ url, blob });
    return url;
  });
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

function installChromeRuntime(sendMessageImpl) {
  const portMessages = [];
  let portListener = null;
  const port = {
    postMessage(message) {
      portMessages.push(message);
      portListener?.({ requestId: message.requestId, ok: true });
    },
    onMessage: {
      addListener(listener) {
        portListener = listener;
      },
    },
    onDisconnect: { addListener() {} },
    disconnect: vi.fn(),
  };
  const runtime = {
    lastError: null,
    sendMessage: vi.fn(
      sendMessageImpl ||
        ((message, callback) => {
          callback?.({ ok: true, downloadId: 1 });
        }),
    ),
    connect: vi.fn(() => port),
    getURL: (path) => `chrome-extension://test/${path}`,
  };
  vi.stubGlobal("chrome", { runtime });
  return { runtime, portMessages };
}

function createImage(attributes = {}, options = {}) {
  return {
    tagName: "IMG",
    dataset: {},
    src: options.src || "",
    currentSrc: options.currentSrc || options.src || "",
    naturalWidth: options.naturalWidth || 640,
    width: options.naturalWidth || 640,
    clientWidth: options.naturalWidth || 640,
    parentElement: null,
    closest: () => null,
    getAttribute: (name) => attributes[name] ?? null,
  };
}

function createVideo(options = {}) {
  return {
    tagName: "VIDEO",
    isConnected: true,
    dataset: options.dataset || { imdCaptureId: "video-1" },
    currentSrc: options.currentSrc || "",
    src: options.src || options.currentSrc || "",
    currentTime: options.currentTime ?? 12.5,
    paused: options.paused ?? false,
    playbackRate: 1,
    defaultPlaybackRate: 1,
    muted: false,
    loop: options.loop ?? false,
    duration: options.duration ?? 120,
    videoWidth: 1920,
    videoHeight: 1080,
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

function resetState() {
  setSettings({ ...DEFAULT_SETTINGS });
  activeBlobJobIds.clear();
  activeDirectDownloadIds.clear();
  pendingVideoActionIds.clear();
  blobJobIntent.clear();
  blobDownloadRequests.clear();
  canceledBlobJobs.clear();
  finalizingBlobJobIds.clear();
  videoTrimRecordings.clear();
  mediaControls.clear();
  blobDownloadPanels.clear();
  blobDownloadStack?.remove();
  setBlobDownloadStack(null);
  setContextMenuEl(null);
  setContextMenuMedia(null);
  setBlobStorePort(null);
  document.body.innerHTML = "";
  showToast.mockClear();
}

beforeEach(() => {
  createdUrls.length = 0;
  stubUrlObjectMethods();
  resetState();
});

afterEach(() => {
  restoreUrlCreate?.();
  restoreUrlRevoke?.();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("full media download contract", () => {
  it("downloads the highest-resolution image candidate and preserves the source URL", async () => {
    const image = createImage(
      {
        srcset: "https://cdn.test/img/small.jpg 640w, https://cdn.test/img/full.png 1920w",
      },
      {
        src: "https://cdn.test/img/small.jpg",
        currentSrc: "https://cdn.test/img/small.jpg",
      },
    );
    settings.downloadFolder = "Photos";
    settings.showSaveAs = true;
    const { runtime } = installChromeRuntime((message, callback) => {
      callback({ ok: true, downloadId: 11 });
    });

    await downloadMedia(image);

    expect(runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "download",
        url: "https://cdn.test/img/full.png",
        mediaType: "image",
        videoId: null,
        folder: "Photos",
        saveAs: true,
      }),
      expect.any(Function),
    );
    expect(showToast).toHaveBeenCalledWith("Image download started.");
    expect(createdUrls).toHaveLength(0);
  });

  it("starts a full direct video download from the source without seeking or mutating playback", async () => {
    const video = createVideo({
      dataset: { imdCaptureId: "direct-1" },
      currentSrc: "https://cdn.test/videos/clip.mp4?token=1",
      currentTime: 47.25,
      paused: false,
      loop: true,
    });
    const { runtime } = installChromeRuntime((message, callback) => {
      expect(message.videoId).toBe("direct-1");
      expect(activeDirectDownloadIds.has("direct-1")).toBe(true);
      expect(pendingVideoActionIds.has("direct-1")).toBe(false);
      callback({ ok: true, downloadId: 21 });
    });

    await downloadMedia(video);

    expect(runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "download",
        url: "https://cdn.test/videos/clip.mp4?token=1",
        mediaType: "video",
        videoId: "direct-1",
      }),
      expect.any(Function),
    );
    expect(runtime.sendMessage.mock.calls[0][0]).not.toHaveProperty("startTime");
    expect(video.currentTime).toBe(47.25);
    expect(video.paused).toBe(false);
    expect(video.loop).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.load).not.toHaveBeenCalled();
    expect(pendingVideoActionIds.has("direct-1")).toBe(false);
    expect(activeDirectDownloadIds.has("direct-1")).toBe(true);
    expect(showToast).toHaveBeenCalledWith("Video download started.");
  });

  it("blocks a second operation while a direct video action is still pending", async () => {
    const video = createVideo({
      dataset: { imdCaptureId: "pending-1" },
      currentSrc: "https://cdn.test/videos/pending.mp4",
    });
    let resolveDownload;
    const { runtime } = installChromeRuntime((message, callback) => {
      resolveDownload = () => callback({ ok: true, downloadId: 5 });
    });

    const first = downloadMedia(video);
    expect(pendingVideoActionIds.has("pending-1")).toBe(true);
    await downloadMedia(video);
    expect(showToast).toHaveBeenCalledWith("A video operation is already in progress.");
    expect(runtime.sendMessage).toHaveBeenCalledTimes(1);

    resolveDownload();
    await first;
    expect(pendingVideoActionIds.has("pending-1")).toBe(false);
    expect(activeDirectDownloadIds.has("pending-1")).toBe(true);
  });

  it("blocks when the video already has an active blob, direct, or pending job", async () => {
    const cases = [
      () => pendingVideoActionIds.add("busy-1"),
      () => activeBlobJobIds.add("busy-1"),
      () => activeDirectDownloadIds.add("busy-1"),
    ];
    for (const markBusy of cases) {
      resetState();
      markBusy();
      const video = createVideo({
        dataset: { imdCaptureId: "busy-1" },
        currentSrc: "https://cdn.test/videos/busy.mp4",
      });
      const { runtime } = installChromeRuntime();
      await downloadMedia(video);
      expect(runtime.sendMessage).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith("A video operation is already in progress.");
    }
  });

  it("clears direct-download tracking when the worker rejects the download", async () => {
    const video = createVideo({
      dataset: { imdCaptureId: "fail-1" },
      currentSrc: "https://cdn.test/videos/fail.mp4",
    });
    installChromeRuntime((_message, callback) => callback({ ok: false, error: "Disk full." }));

    await expect(downloadMedia(video)).rejects.toThrow("Disk full.");
    expect(activeDirectDownloadIds.has("fail-1")).toBe(false);
    expect(pendingVideoActionIds.has("fail-1")).toBe(false);

    const second = createVideo({
      dataset: { imdCaptureId: "fail-2" },
      currentSrc: "https://cdn.test/videos/fail2.mp4",
    });
    const { runtime } = installChromeRuntime((_message, callback) => {
      runtime.lastError = { message: "Extension context invalidated." };
      callback(undefined);
    });
    await expect(downloadMedia(second)).rejects.toThrow("Extension context invalidated.");
    expect(activeDirectDownloadIds.has("fail-2")).toBe(false);
    expect(pendingVideoActionIds.has("fail-2")).toBe(false);
  });

  it("dispatches a full blob-video download job (not a trim) and persists its metadata", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-03T04:05:06.000Z"));
    const timestamp = Date.parse("2026-02-03T04:05:06.000Z");
    const video = createVideo({
      dataset: { imdCaptureId: "blob-1" },
      currentSrc: "blob:https://page.test/stream-id",
      currentTime: 18.75,
      paused: true,
      loop: true,
    });
    canceledBlobJobs.add("blob-1");
    const events = [];
    const onDownload = (event) => events.push(event);
    window.addEventListener(BLOB_DOWNLOAD_EVENT, onDownload);
    const { portMessages } = installChromeRuntime();

    await downloadMedia(video);
    window.removeEventListener(BLOB_DOWNLOAD_EVENT, onDownload);

    expect(events).toHaveLength(1);
    const detail = events[0].detail;
    expect(detail).toEqual({
      url: "blob:https://page.test/stream-id",
      filename: `video-${timestamp}.mp4`,
      videoId: "blob-1",
    });
    expect(detail).not.toHaveProperty("startTime");
    expect(blobJobIntent.get("blob-1")).toBe("download");
    expect(blobDownloadRequests.get("blob-1")).toEqual(detail);
    expect(canceledBlobJobs.has("blob-1")).toBe(false);
    expect(portMessages.find((message) => message.action === "job-start")).toMatchObject({
      action: "job-start",
      jobId: "blob-1",
      filename: `video-${timestamp}.mp4`,
      folder: "",
      saveAs: false,
    });
    expect(video.currentTime).toBe(18.75);
    expect(video.paused).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.load).not.toHaveBeenCalled();
    expect(activeDirectDownloadIds.has("blob-1")).toBe(false);
    expect(pendingVideoActionIds.has("blob-1")).toBe(false);
    expect(showToast).toHaveBeenCalledWith("Video download started.");
  });

  it.each([
    ["https://cdn.cdninstagram.com/media/original.mp4?token=1", "original.mp4"],
    ["https://cdn.cdninstagram.com/media/?token=1", "video-123456789.mp4"],
  ])("names Instagram downloads from the selected video URL %s", async (url, filename) => {
    vi.stubGlobal("location", new URL("https://www.instagram.com/reels/"));
    vi.useFakeTimers();
    vi.setSystemTime(123456789);
    const video = createVideo({ currentSrc: "blob:https://www.instagram.com/source" });
    video.closest = () => ({ getAttribute: () => "/reel/post-code/" });
    const { portMessages } = installChromeRuntime();
    await downloadMedia(video, url);
    expect(portMessages.find((message) => message.action === "job-start")?.filename).toBe(filename);
  });

  it("routes Telegram progressive full downloads through the page-media event with the media filename", async () => {
    const video = createVideo({
      dataset: { imdCaptureId: "tg-1" },
      currentSrc: "https://web.telegram.org/a/progressive/document123.mp4?x=1",
      currentTime: 7.5,
      paused: false,
    });
    const pageEvents = [];
    const blobEvents = [];
    const onPage = (event) => pageEvents.push(event);
    const onBlob = (event) => blobEvents.push(event);
    window.addEventListener(PAGE_MEDIA_DOWNLOAD_EVENT, onPage);
    window.addEventListener(BLOB_DOWNLOAD_EVENT, onBlob);
    const { portMessages } = installChromeRuntime();

    await downloadMedia(video);
    window.removeEventListener(PAGE_MEDIA_DOWNLOAD_EVENT, onPage);
    window.removeEventListener(BLOB_DOWNLOAD_EVENT, onBlob);

    expect(pageEvents).toHaveLength(1);
    expect(blobEvents).toHaveLength(0);
    expect(pageEvents[0].detail).toMatchObject({
      url: "https://web.telegram.org/a/progressive/document123.mp4?x=1",
      filename: "document123.mp4",
      videoId: "tg-1",
    });
    expect(blobJobIntent.get("tg-1")).toBe("download");
    expect(portMessages.find((message) => message.action === "job-start")?.jobId).toBe("tg-1");
    expect(video.currentTime).toBe(7.5);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("saves a background anchor result under the given filename and revokes the URL later", async () => {
    vi.useFakeTimers();
    const video = createVideo({
      dataset: { imdCaptureId: "anchor-1" },
      currentSrc: "https://cdn.test/videos/anchor.mp4",
    });
    const blob = new Blob(["video-bytes"], { type: "video/mp4" });
    const fetchMock = vi.fn(async () => ({ blob: async () => blob }));
    vi.stubGlobal("fetch", fetchMock);
    const clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click() {
      clicked.push({ href: this.getAttribute("href"), download: this.download });
    });
    installChromeRuntime((message, callback) => {
      if (message.action === "download") {
        callback({
          ok: true,
          anchor: { href: "https://worker.test/fetched-media", filename: "anchor.mp4" },
        });
      }
    });

    await downloadMedia(video);

    expect(fetchMock).toHaveBeenCalledWith("https://worker.test/fetched-media");
    expect(createdUrls).toHaveLength(1);
    expect(createdUrls[0].blob).toBe(blob);
    expect(clicked).toEqual([{ href: createdUrls[0].url, download: "anchor.mp4" }]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrls[0].url);
    expect(showToast).toHaveBeenCalledWith("Video download started.");
  });

  it("hands anchor saves to the worker on sandboxed documents instead of fetching in the page", async () => {
    vi.stubGlobal("origin", "null");
    const image = createImage(
      { srcset: "https://cdn.test/img/photo.png 1200w" },
      { src: "https://cdn.test/img/photo.png" },
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const messages = [];
    installChromeRuntime((message, callback) => {
      messages.push(message);
      if (message.action === "download") {
        callback({
          ok: true,
          anchor: { href: "data:image/png;base64,AAA", filename: "photo.png" },
        });
      } else {
        callback({ ok: true });
      }
    });

    await downloadMedia(image);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(messages.map((message) => message.action)).toEqual(["download", "saveAnchor"]);
    expect(messages[1]).toMatchObject({
      action: "saveAnchor",
      href: "data:image/png;base64,AAA",
      filename: "photo.png",
    });
  });

  it("saves blob image captures via anchor when no download folder is set so Save As remembers the last folder", async () => {
    vi.useFakeTimers();
    const now = 1_766_750_000_000;
    vi.setSystemTime(now);
    settings.downloadFolder = "";
    settings.showSaveAs = false;
    settings.captureType = "png";
    const image = createImage({}, { src: "blob:https://site.test/frame-1" });
    const frameBlob = new Blob(["frame"], { type: "image/png" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ blob: async () => frameBlob }));
    const createdUrls = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      const url = `blob:saved-${createdUrls.length + 1}`;
      createdUrls.push({ url, blob });
      return url;
    });
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clicked = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clicked.push({ href: this.href, download: this.download });
    };
    const sendMessage = vi.fn();
    installChromeRuntime(sendMessage);

    try {
      await downloadMedia(image, "blob:https://site.test/frame-1");
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }

    expect(sendMessage).not.toHaveBeenCalled();
    expect(clicked).toEqual([{ href: createdUrls[0].url, download: `image-${now}.png` }]);
    vi.advanceTimersByTime(60_000);
    expect(revokeSpy).toHaveBeenCalledWith(createdUrls[0].url);
  });

  it("uses showSaveFilePicker for anchor saves when Save As is on to avoid (1) suffixes", async () => {
    settings.downloadFolder = "";
    settings.showSaveAs = true;
    const image = createImage(
      { srcset: "https://cdn.test/img/epwuvlK0BA5.jpg 1200w" },
      { src: "https://cdn.test/img/epwuvlK0BA5.jpg" },
    );
    const fetchedBlob = new Blob(["image-bytes"], { type: "image/jpeg" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ blob: async () => fetchedBlob }));
    const write = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const showSaveFilePicker = vi.fn().mockResolvedValue({
      createWritable: vi.fn().mockResolvedValue({ write, close, abort: vi.fn() }),
    });
    vi.stubGlobal("showSaveFilePicker", showSaveFilePicker);
    const clicked = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clicked.push({ href: this.href, download: this.download });
    };
    installChromeRuntime((message, callback) => {
      callback({
        ok: true,
        anchor: { href: "data:image/jpeg;base64,AAA", filename: "epwuvlK0BA5.jpg" },
      });
    });

    try {
      await downloadMedia(image);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }

    expect(showSaveFilePicker).toHaveBeenCalledWith({
      id: "imd-save",
      suggestedName: "epwuvlK0BA5.jpg",
    });
    expect(write).toHaveBeenCalledWith(fetchedBlob);
    expect(close).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([]);
  });

  it("does not fall back to anchor download when the user cancels showSaveFilePicker", async () => {
    settings.downloadFolder = "";
    settings.showSaveAs = true;
    const image = createImage({}, { src: "https://cdn.test/img/photo.jpg" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ blob: async () => new Blob(["x"]) }));
    vi.stubGlobal(
      "showSaveFilePicker",
      vi.fn().mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" })),
    );
    const clicked = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clicked.push(this.download);
    };
    installChromeRuntime((message, callback) => {
      callback({
        ok: true,
        anchor: { href: "data:image/jpeg;base64,AAA", filename: "photo.jpg" },
      });
    });

    try {
      await downloadMedia(image);
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }

    expect(clicked).toEqual([]);
    expect(showToast).not.toHaveBeenCalledWith("Image download started.");
  });
});

describe("downloadBlobFile contract", () => {
  it("applies a clean folder and forces saveAs off when a folder is configured", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", {
      runtime: { lastError: null },
      downloads: {
        download: vi.fn((options, callback) => callback(9)),
      },
    });
    const blob = new Blob(["media"], { type: "video/mp4" });

    await downloadBlobFile(blob, "video-1.mp4", "  Clips/Sub  ", true);

    const options = chrome.downloads.download.mock.calls[0][0];
    expect(options).toEqual({
      url: createdUrls[0].url,
      saveAs: false,
      conflictAction: "overwrite",
      filename: "Clips/Sub/video-1.mp4",
    });
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrls[0].url);
  });

  it("never passes a filename to chrome.downloads when Save As is enabled", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", {
      runtime: { lastError: null },
      downloads: { download: vi.fn((options, callback) => callback(3)) },
    });

    await downloadBlobFile(new Blob(["a"]), "video-1.mp4", "", true);

    const options = chrome.downloads.download.mock.calls[0][0];
    expect(options.saveAs).toBe(true);
    expect(options).not.toHaveProperty("filename");
    expect(options.conflictAction).toBe("overwrite");
  });

  it("does not prepend the reserved imgdownloader_files folder", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", {
      runtime: { lastError: null },
      downloads: { download: vi.fn((options, callback) => callback(4)) },
    });

    await downloadBlobFile(new Blob(["a"]), "clip.mp4", "imgdownloader_files/media", true);

    const options = chrome.downloads.download.mock.calls[0][0];
    expect(options.saveAs).toBe(true);
    expect(options).not.toHaveProperty("filename");
  });

  it("reports chrome.downloads failures without leaving the object URL leaked forever", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", {
      runtime: { lastError: null },
      downloads: {
        download: vi.fn((_options, callback) => {
          chrome.runtime.lastError = { message: "User cancelled." };
          callback(undefined);
        }),
      },
    });

    await downloadBlobFile(new Blob(["a"]), "clip.mp4", "", false);

    expect(showToast).toHaveBeenCalledWith("Blob download failed: User cancelled.");
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrls[0].url);
  });

  it("falls back to an anchor download when chrome.downloads is unavailable", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", { runtime: { lastError: null } });
    const clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click() {
      clicked.push({ href: this.getAttribute("href"), download: this.download });
    });

    await downloadBlobFile(new Blob(["a"]), "clip.mp4", "Clips", false);

    expect(clicked).toEqual([{ href: createdUrls[0].url, download: "Clips/clip.mp4" }]);
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrls[0].url);
  });

  it("delegates sandboxed blob downloads to the worker downloadMuxUrl action", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("origin", "null");
    const { runtime } = installChromeRuntime((_message, callback) => callback({ ok: true }));
    chrome.downloads = { download: vi.fn() };

    await downloadBlobFile(new Blob(["a"]), "clip.mp4", "Clips", true);

    expect(runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "downloadMuxUrl",
        url: createdUrls[0].url,
        filename: "clip.mp4",
        folder: "Clips",
        saveAs: true,
      }),
      expect.any(Function),
    );
    expect(chrome.downloads.download).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrls[0].url);
  });
});

// Guard against accidental removal of the active-state contract used by the UI.
it("treats recording and progress as active download states", () => {
  expect(ACTIVE_DOWNLOAD_STATES.has("recording")).toBe(true);
  expect(ACTIVE_DOWNLOAD_STATES.has("progress")).toBe(true);
  expect(ACTIVE_DOWNLOAD_STATES.has("complete")).toBe(false);
  expect(TRIM_ICON).not.toBe(STOP_ICON);
});
