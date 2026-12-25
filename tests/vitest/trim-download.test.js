// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  preloadFfmpeg: vi.fn(async () => {}),
}));

vi.mock("../../src/content/toast.js", () => ({ showToast: mocks.showToast }));
vi.mock("../../src/content/blob-mux.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, preloadFfmpeg: mocks.preloadFfmpeg };
});

import { showToast } from "../../src/content/toast.js";
import { preloadFfmpeg } from "../../src/content/blob-mux.js";
import { startTrimRecording, triggerTrim } from "../../src/content/video-trim.js";
import {
  cancelLocalMux,
  muxTracksIndependently,
  muxTracksLocally,
  releaseMuxUrl,
} from "../../src/content/blob-mux.js";
import {
  BLOB_CONTROL_EVENT,
  BLOB_TRIM_EVENT,
  FFMPEG_HOST_CHANNEL,
  STOP_ICON,
  TRIM_ICON,
} from "../../src/content/constants.js";
import { DEFAULT_SETTINGS } from "../../src/shared/settings.js";
import {
  activeBlobJobIds,
  activeDirectDownloadIds,
  activeIndependentMuxes,
  activeMuxWorkers,
  blobJobIntent,
  blobStorePending,
  canceledBlobJobs,
  finalizingBlobJobIds,
  mediaControls,
  muxOutputWorkers,
  pendingVideoActionIds,
  setBlobStorePort,
  setContextMenuEl,
  setContextMenuMedia,
  setFfmpegHostFrame,
  setFfmpegHostPromise,
  setSettings,
  settings,
  videoTrimRecordings,
} from "../../src/content/state.js";
import { refreshMediaActionState } from "../../src/content/action-ui.js";

class FakeMediaRecorder {
  static instances = [];
  static supported = new Set(["video/mp4"]);
  static isTypeSupported(type) {
    return FakeMediaRecorder.supported.has(type);
  }

  constructor(stream, options) {
    this.stream = stream;
    this.options = options;
    this.mimeType = options.mimeType;
    this.state = "inactive";
    this.listeners = new Map();
    this.timeslice = null;
    FakeMediaRecorder.instances.push(this);
  }

  addEventListener(type, listener, options = {}) {
    const entries = this.listeners.get(type) || [];
    entries.push({ listener, once: Boolean(options.once) });
    this.listeners.set(type, entries);
  }

  emit(type, event = {}) {
    const entries = this.listeners.get(type) || [];
    this.listeners.set(
      type,
      entries.filter((entry) => !entry.once),
    );
    entries.forEach((entry) => entry.listener(event));
  }

  start(timeslice) {
    this.state = "recording";
    this.timeslice = timeslice;
  }

  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    const chunk = new Blob(["recorded-video"], { type: this.mimeType });
    queueMicrotask(() => {
      this.emit("dataavailable", { data: chunk });
      this.emit("stop");
    });
  }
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
          callback?.({ ok: true });
        }),
    ),
    connect: vi.fn(() => port),
    getURL: (path) => `chrome-extension://test/${path}`,
  };
  const downloads = {
    download: vi.fn((options, callback) => callback(77)),
    search: vi.fn(async () => []),
    onChanged: { addListener() {} },
  };
  vi.stubGlobal("chrome", {
    runtime,
    downloads,
    tabs: {
      sendMessage: vi.fn(async () => ({})),
    },
    storage: {
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
      },
    },
  });
  return { runtime, portMessages, downloads };
}

function stubUrlMethods() {
  const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  URL.createObjectURL = vi.fn(() => "blob:https://page.test/trim-output");
  URL.revokeObjectURL = vi.fn();
  return () => {
    if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
    else delete URL.createObjectURL;
    if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
    else delete URL.revokeObjectURL;
  };
}

function createVideo(options = {}) {
  const listeners = new Map();
  const video = {
    tagName: "VIDEO",
    isConnected: true,
    dataset: options.dataset || { imdCaptureId: "trim-video-1" },
    currentSrc: options.currentSrc ?? "https://cdn.test/movie.mp4",
    src: options.src ?? options.currentSrc ?? "https://cdn.test/movie.mp4",
    currentTime: options.currentTime ?? 23.4,
    paused: options.paused ?? false,
    loop: options.loop ?? false,
    duration: options.duration ?? 100,
    videoWidth: options.videoWidth ?? 1920,
    videoHeight: options.videoHeight ?? 1080,
    readyState: 4,
    querySelectorAll: options.querySelectorAll || (() => []),
    closest: () => null,
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    load: vi.fn(),
    captureStream: options.captureStream,
    addEventListener: vi.fn((type, listener, opts) => {
      const entries = listeners.get(type) || [];
      entries.push({ listener, opts });
      listeners.set(type, entries);
    }),
    removeEventListener: vi.fn((type, listener) => {
      const entries = listeners.get(type) || [];
      listeners.set(
        type,
        entries.filter((entry) => entry.listener !== listener),
      );
    }),
    emit(type, event = {}) {
      (listeners.get(type) || []).slice().forEach((entry) => entry.listener(event));
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
  return video;
}

function createTrimButton() {
  return {
    dataset: {},
    disabled: false,
    title: "",
    innerHTML: "",
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
  };
}

function createCaptureStream() {
  return { getVideoTracks: () => [{ kind: "video" }] };
}

function resetState() {
  setSettings({ ...DEFAULT_SETTINGS });
  activeBlobJobIds.clear();
  activeDirectDownloadIds.clear();
  pendingVideoActionIds.clear();
  blobJobIntent.clear();
  canceledBlobJobs.clear();
  finalizingBlobJobIds.clear();
  videoTrimRecordings.clear();
  activeIndependentMuxes.clear();
  activeMuxWorkers.clear();
  muxOutputWorkers.clear();
  blobStorePending.clear();
  mediaControls.clear();
  setBlobStorePort(null);
  setContextMenuEl(null);
  setContextMenuMedia(null);
  setFfmpegHostFrame(null);
  setFfmpegHostPromise(null);
  document.body.innerHTML = "";
  document.querySelectorAll("iframe").forEach((frame) => frame.remove());
  showToast.mockClear();
  preloadFfmpeg.mockClear();
  FakeMediaRecorder.instances = [];
  FakeMediaRecorder.supported = new Set(["video/mp4"]);
}

let restoreUrlMethods;

beforeEach(() => {
  restoreUrlMethods = stubUrlMethods();
  globalThis.MediaRecorder = FakeMediaRecorder;
  resetState();
});

afterEach(() => {
  restoreUrlMethods?.();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function flushMicrotasks(count = 12) {
  for (let index = 0; index < count; index += 1) await Promise.resolve();
}

describe("trim download contract", () => {
  it("starts a page-media trim from the current playback time and opens a persisted job", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-04T05:06:07.000Z"));
    const timestamp = Date.parse("2026-03-04T05:06:07.000Z");
    settings.downloadFolder = "Trims";
    settings.showSaveAs = true;
    const video = createVideo({
      dataset: { imdCaptureId: "trim-page-1" },
      currentSrc: "https://cdn.test/movie.mp4",
      currentTime: 23.4,
      paused: false,
    });
    const button = createTrimButton();
    const events = [];
    const onTrim = (event) => events.push(event);
    window.addEventListener(BLOB_TRIM_EVENT, onTrim);
    const { portMessages } = installChromeRuntime();
    canceledBlobJobs.add("trim-page-1");

    triggerTrim(video, button);
    window.removeEventListener(BLOB_TRIM_EVENT, onTrim);

    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({
      url: "https://cdn.test/movie.mp4",
      filename: `video-${timestamp}.mp4`,
      videoId: "trim-page-1",
      startTime: 23.4,
    });
    expect(blobJobIntent.get("trim-page-1")).toBe("trim");
    expect(canceledBlobJobs.has("trim-page-1")).toBe(false);
    expect(portMessages.find((message) => message.action === "job-start")).toMatchObject({
      action: "job-start",
      jobId: "trim-page-1",
      filename: `video-${timestamp}.mp4`,
      folder: "Trims",
      saveAs: true,
    });
    expect(button.dataset.recording).toBe("true");
    expect(button.title).toBe("Save trim");
    expect(button.getAttribute("aria-label")).toBe("Save trim");
    expect(button.innerHTML).toBe(STOP_ICON);
    expect(preloadFfmpeg).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("Trim recording started.");
    expect(video.currentTime).toBe(23.4);
    expect(video.paused).toBe(false);
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
  });

  it("starts blob and Telegram trims from the current time without preloading FFmpeg", async () => {
    const cases = [
      {
        id: "trim-blob-1",
        url: "blob:https://page.test/stream",
        currentTime: 8.75,
      },
      {
        id: "trim-tg-1",
        url: "https://web.telegram.org/a/progressive/stream.mp4",
        currentTime: 3.5,
      },
    ];
    for (const item of cases) {
      resetState();
      const video = createVideo({
        dataset: { imdCaptureId: item.id },
        currentSrc: item.url,
        currentTime: item.currentTime,
      });
      const events = [];
      const onTrim = (event) => events.push(event);
      window.addEventListener(BLOB_TRIM_EVENT, onTrim);
      const { portMessages } = installChromeRuntime();

      triggerTrim(video, createTrimButton());
      window.removeEventListener(BLOB_TRIM_EVENT, onTrim);

      expect(events).toHaveLength(1);
      expect(events[0].detail.startTime).toBe(item.currentTime);
      expect(blobJobIntent.get(item.id)).toBe("trim");
      expect(portMessages.find((message) => message.action === "job-start")?.jobId).toBe(item.id);
      expect(preloadFfmpeg).not.toHaveBeenCalled();
    }
  });

  it("clamps negative or missing playback times to zero", () => {
    const video = createVideo({
      dataset: { imdCaptureId: "trim-zero" },
      currentSrc: "https://cdn.test/movie.mp4",
      currentTime: -4,
    });
    const events = [];
    const onTrim = (event) => events.push(event);
    window.addEventListener(BLOB_TRIM_EVENT, onTrim);
    installChromeRuntime();

    triggerTrim(video, null);
    window.removeEventListener(BLOB_TRIM_EVENT, onTrim);

    expect(events[0].detail.startTime).toBe(0);
  });

  it("finalizes an active trim on the second click instead of starting another recording", () => {
    const video = createVideo({
      dataset: { imdCaptureId: "trim-page-2" },
      currentSrc: "https://cdn.test/movie.mp4",
      currentTime: 12,
    });
    const button = createTrimButton();
    const trimEvents = [];
    const controlEvents = [];
    const onTrim = (event) => trimEvents.push(event);
    const onControl = (event) => controlEvents.push(event);
    window.addEventListener(BLOB_TRIM_EVENT, onTrim);
    window.addEventListener(BLOB_CONTROL_EVENT, onControl);
    const { portMessages } = installChromeRuntime();

    triggerTrim(video, button);
    activeBlobJobIds.add("trim-page-2");
    const messagesAfterStart = portMessages.length;
    triggerTrim(video, button);
    window.removeEventListener(BLOB_TRIM_EVENT, onTrim);
    window.removeEventListener(BLOB_CONTROL_EVENT, onControl);

    expect(trimEvents).toHaveLength(1);
    expect(controlEvents).toHaveLength(1);
    expect(controlEvents[0].detail).toEqual({ videoId: "trim-page-2", action: "save" });
    expect(portMessages).toHaveLength(messagesAfterStart);
    expect(blobJobIntent.get("trim-page-2")).toBe("trim");
    expect(finalizingBlobJobIds.has("trim-page-2")).toBe(true);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Finalizing trim…");
    expect(showToast).toHaveBeenCalledWith("Finalizing trim…");
  });

  it("refuses a conflicting full download or direct download while trimming", () => {
    const busyCases = [
      { intent: "download", activeBlob: true, activeDirect: false, pending: false },
      { intent: null, activeBlob: true, activeDirect: false, pending: false },
      { intent: null, activeBlob: false, activeDirect: true, pending: false },
      { intent: null, activeBlob: false, activeDirect: false, pending: true },
    ];
    for (const busy of busyCases) {
      resetState();
      const video = createVideo({
        dataset: { imdCaptureId: "trim-busy" },
        currentSrc: "https://cdn.test/movie.mp4",
      });
      if (busy.intent) blobJobIntent.set("trim-busy", busy.intent);
      if (busy.activeBlob) activeBlobJobIds.add("trim-busy");
      if (busy.activeDirect) activeDirectDownloadIds.add("trim-busy");
      if (busy.pending) pendingVideoActionIds.add("trim-busy");
      const trimEvents = [];
      const onTrim = (event) => trimEvents.push(event);
      window.addEventListener(BLOB_TRIM_EVENT, onTrim);
      installChromeRuntime();

      triggerTrim(video, createTrimButton());
      window.removeEventListener(BLOB_TRIM_EVENT, onTrim);

      expect(trimEvents).toHaveLength(0);
      expect(showToast).toHaveBeenCalledWith("A video operation is already in progress.");
      expect(blobJobIntent.get("trim-busy")).toBe(busy.intent ?? undefined);
    }
  });

  it("reflects active and finalizing trim state on both hover and context-menu buttons", () => {
    const media = createVideo({ dataset: { imdCaptureId: "trim-ui" } });
    const makeSurface = () => {
      const downloadBtn = {
        disabled: false,
        title: "",
        classList: { toggle: vi.fn() },
        setAttribute: vi.fn(),
      };
      const trimBtn = {
        dataset: {},
        disabled: false,
        title: "",
        innerHTML: "",
        setAttribute: vi.fn(),
      };
      return {
        root: {
          querySelector(selector) {
            if (selector === ".imd-down-btn") return downloadBtn;
            if (selector === ".imd-trim-btn") return trimBtn;
            return null;
          },
        },
        downloadBtn,
        trimBtn,
      };
    };
    const hover = makeSurface();
    const menu = makeSurface();
    mediaControls.set(media, hover.root);
    setContextMenuEl(menu.root);
    setContextMenuMedia(media);
    blobJobIntent.set("trim-ui", "trim");
    activeBlobJobIds.add("trim-ui");

    refreshMediaActionState(media);
    for (const surface of [hover, menu]) {
      expect(surface.downloadBtn.disabled).toBe(true);
      expect(surface.trimBtn.dataset.recording).toBe("true");
      expect(surface.trimBtn.innerHTML).toBe(STOP_ICON);
      expect(surface.trimBtn.title).toBe("Save trim");
      expect(surface.trimBtn.setAttribute).toHaveBeenCalledWith("aria-label", "Save trim");
    }

    finalizingBlobJobIds.add("trim-ui");
    refreshMediaActionState(media);
    for (const surface of [hover, menu]) {
      expect(surface.trimBtn.disabled).toBe(true);
      expect(surface.trimBtn.title).toBe("Finalizing trim…");
      expect(surface.trimBtn.setAttribute).toHaveBeenLastCalledWith(
        "aria-label",
        "Finalizing trim…",
      );
    }
  });

  it("records, restores paused/loop playback state, and resolves the saved trim blob", async () => {
    const stream = createCaptureStream();
    const video = createVideo({
      dataset: { imdCaptureId: "live-trim-1" },
      currentTime: 12.5,
      paused: true,
      loop: true,
      duration: 30,
      captureStream: vi.fn(() => stream),
    });

    const recording = startTrimRecording(video);
    const recorder = FakeMediaRecorder.instances[0];

    expect(recording.startTime).toBe(12.5);
    expect(recorder.options).toEqual({
      mimeType: "video/mp4",
      videoBitsPerSecond: 12_000_000,
      audioBitsPerSecond: 128_000,
    });
    expect(recorder.timeslice).toBe(1000);
    expect(video.loop).toBe(false);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.listenerCount("timeupdate")).toBe(1);

    recorder.emit("dataavailable", { data: new Blob(["chunk-1"]) });
    recorder.emit("dataavailable", { data: new Blob([]) });
    recording.save();

    const blob = await recording.promise;
    expect(blob.type).toBe("video/mp4");
    expect(await blob.text()).toBe("chunk-1recorded-video");
    expect(video.loop).toBe(true);
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.listenerCount("timeupdate")).toBe(0);
    expect(video.listenerCount("ended")).toBe(0);
  });

  it("rejects a canceled live trim and restores playback state", async () => {
    const video = createVideo({
      dataset: { imdCaptureId: "live-trim-2" },
      currentTime: 4,
      paused: true,
      loop: false,
      duration: 20,
      captureStream: vi.fn(createCaptureStream),
    });

    const recording = startTrimRecording(video);
    const recorder = FakeMediaRecorder.instances[0];
    recording.cancel();

    await expect(recording.promise).rejects.toThrow("Recording cancelled.");
    expect(recorder.state).toBe("inactive");
    expect(video.loop).toBe(false);
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.listenerCount("timeupdate")).toBe(0);
    await flushMicrotasks();
    recording.cancel();
    expect(video.pause).toHaveBeenCalledTimes(1);
  });

  it("auto-saves a live trim at the end of the video and selects bitrate tiers by resolution", async () => {
    const tiers = [
      { width: 3840, height: 2160, bits: 30_000_000 },
      { width: 2560, height: 1440, bits: 20_000_000 },
      { width: 1920, height: 1080, bits: 12_000_000 },
      { width: 1280, height: 720, bits: 8_000_000 },
    ];
    for (const tier of tiers) {
      FakeMediaRecorder.instances = [];
      const video = createVideo({
        currentTime: 29.9,
        duration: 30,
        paused: false,
        loop: true,
        videoWidth: tier.width,
        videoHeight: tier.height,
        captureStream: vi.fn(createCaptureStream),
      });
      const recording = startTrimRecording(video);
      expect(FakeMediaRecorder.instances[0].options.videoBitsPerSecond).toBe(tier.bits);
      recording.cancel();
      await expect(recording.promise).rejects.toThrow("Recording cancelled.");
      await flushMicrotasks();
    }

    const endVideo = createVideo({
      currentTime: 29.9,
      duration: 30,
      paused: false,
      loop: true,
      captureStream: vi.fn(createCaptureStream),
    });
    const recording = startTrimRecording(endVideo);
    const recorder = FakeMediaRecorder.instances.at(-1);
    endVideo.currentTime = 29.95;
    endVideo.emit("timeupdate");
    await flushMicrotasks();
    const blob = await recording.promise;
    expect(recorder.state).toBe("inactive");
    expect(blob.type).toBe("video/mp4");
    expect(endVideo.loop).toBe(true);
    expect(endVideo.listenerCount("timeupdate")).toBe(0);
  });

  it("explains unsupported live recording environments", () => {
    vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
    expect(() => startTrimRecording(createVideo({}))).toThrow(
      "This browser does not support video recording.",
    );
    expect(() =>
      startTrimRecording(
        createVideo({
          captureStream: () => ({ getVideoTracks: () => [] }),
        }),
      ),
    ).toThrow("The video has no capturable video track.");

    FakeMediaRecorder.supported = new Set();
    expect(() =>
      startTrimRecording(createVideo({ captureStream: vi.fn(createCaptureStream) })),
    ).toThrow("No supported recording MIME type found.");
  });

  it("downloads a saved direct trim recording and resets the button/state", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T06:07:08.000Z"));
    const timestamp = Date.parse("2026-04-05T06:07:08.000Z");
    settings.downloadFolder = "Clips";
    settings.showSaveAs = true;
    const video = createVideo({
      dataset: { imdCaptureId: "direct-trim-1" },
      currentSrc: "",
      src: "",
      currentTime: 2,
      paused: false,
      loop: false,
      duration: 20,
      captureStream: vi.fn(createCaptureStream),
    });
    const button = createTrimButton();
    const { downloads } = installChromeRuntime();

    triggerTrim(video, button);
    expect(videoTrimRecordings.has(video)).toBe(true);
    expect(button.dataset.recording).toBe("true");
    expect(button.title).toBe("Save trim");
    expect(button.innerHTML).toBe(STOP_ICON);

    video.currentTime = 5;
    triggerTrim(video, button);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Finalizing trim…");

    await flushMicrotasks();

    expect(downloads.download).toHaveBeenCalledTimes(1);
    const options = downloads.download.mock.calls[0][0];
    expect(options.filename).toBe(`Clips/video-${timestamp}.mp4`);
    expect(options.saveAs).toBe(false);
    expect(options.conflictAction).toBe("overwrite");
    expect(videoTrimRecordings.has(video)).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.dataset.recording).toBe("false");
    expect(button.title).toBe("Trim from current time");
    expect(button.innerHTML).toBe(TRIM_ICON);
    expect(showToast).toHaveBeenCalledWith("Trim saved.");
  });

  it("reports a failed direct trim start and re-enables the button", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const video = createVideo({
      dataset: { imdCaptureId: "direct-fail-1" },
      currentSrc: "",
      src: "",
    });
    const button = createTrimButton();
    installChromeRuntime();

    triggerTrim(video, button);

    expect(button.disabled).toBe(false);
    expect(videoTrimRecordings.size).toBe(0);
    expect(showToast).toHaveBeenCalledWith("Trim recording failed.");
    expect(consoleError).toHaveBeenCalled();
  });

  it("passes trim startTime/duration to independent mux and supports cancellation", async () => {
    settings.downloadFolder = "Clips";
    settings.showSaveAs = true;
    const { runtime } = installChromeRuntime((message, callback) => callback?.({ ok: true }));
    const muxPromise = muxTracksIndependently(
      "trim-mux-1",
      "video-trim.mp4",
      [
        {
          mimeType: "video/mp4",
          url: "https://cdn.test/video.mp4",
          fullSize: 2000,
          blob: new Blob(["ignored"]),
        },
        {
          mimeType: "audio/mp4",
          url: "https://cdn.test/audio.mp4",
          fullSize: 500,
        },
      ],
      4.25,
      3.5,
    );
    const rejection = muxPromise.then(
      () => null,
      (error) => error,
    );

    expect(runtime.sendMessage).toHaveBeenCalledTimes(1);
    const request = runtime.sendMessage.mock.calls[0][0];
    expect(request).toMatchObject({
      action: "startIndependentMux",
      videoId: "trim-mux-1",
      filename: "video-trim.mp4",
      folder: "Clips",
      saveAs: true,
      startTime: 4.25,
      duration: 3.5,
    });
    expect(request.muxId).toContain("trim-mux-1");
    expect(request.tracks).toEqual([
      { mimeType: "video/mp4", url: "https://cdn.test/video.mp4", fullSize: 2000 },
      { mimeType: "audio/mp4", url: "https://cdn.test/audio.mp4", fullSize: 500 },
    ]);
    expect(activeIndependentMuxes.has("trim-mux-1")).toBe(true);

    cancelLocalMux("trim-mux-1");
    expect(await rejection).toMatchObject({ name: "AbortError" });
    expect(activeIndependentMuxes.has("trim-mux-1")).toBe(false);
    expect(runtime.sendMessage).toHaveBeenLastCalledWith({
      action: "cancelIndependentMux",
      muxId: request.muxId,
    });
  });

  it("posts FFmpeg trim mux settings and resolves/releases the output URL", async () => {
    installChromeRuntime();
    const tracks = [
      { mimeType: "video/mp4", blob: new Blob(["video"]) },
      { mimeType: "audio/mp4", blob: new Blob(["audio"]) },
    ];
    const posted = [];
    const contentWindow = {
      postMessage: vi.fn((data) => {
        posted.push(data);
      }),
    };
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName) => {
      if (String(tagName).toLowerCase() === "iframe") {
        const frame = {
          style: {},
          isConnected: true,
          contentWindow,
          onload: null,
          onerror: null,
          setAttribute: vi.fn(),
          remove: vi.fn(),
        };
        queueMicrotask(() => frame.onload?.());
        return frame;
      }
      return originalCreateElement(tagName);
    });
    vi.spyOn(document.documentElement, "appendChild").mockImplementation((node) => node);

    const pending = muxTracksLocally("trim-local-1", tracks, 1.5, 2.25);
    await flushMicrotasks();

    expect(posted).toHaveLength(1);
    const message = posted[0];
    expect(message.channel).toBe(FFMPEG_HOST_CHANNEL);
    expect(message.action).toBe("mux");
    expect(message.muxId).toContain("trim-local-1");
    expect(message.tracks).toEqual(tracks);
    expect(message.startTime).toBe(1.5);
    expect(message.duration).toBe(2.25);
    expect(activeMuxWorkers.has("trim-local-1")).toBe(true);

    const resultEvent = new Event("message");
    Object.defineProperty(resultEvent, "data", {
      value: {
        channel: FFMPEG_HOST_CHANNEL,
        muxId: message.muxId,
        ok: true,
        url: "blob:https://page.test/muxed",
        extension: "mp4",
      },
    });
    Object.defineProperty(resultEvent, "source", { value: contentWindow });
    window.dispatchEvent(resultEvent);

    const result = await pending;
    expect(result).toMatchObject({ ok: true, url: "blob:https://page.test/muxed" });
    expect(activeMuxWorkers.has("trim-local-1")).toBe(false);
    expect(muxOutputWorkers.has("blob:https://page.test/muxed")).toBe(true);

    releaseMuxUrl("blob:https://page.test/muxed");
    expect(posted.at(-1)).toMatchObject({
      action: "release",
      url: "blob:https://page.test/muxed",
    });
    expect(muxOutputWorkers.has("blob:https://page.test/muxed")).toBe(false);
  });

  it("cancels a local FFmpeg trim mux and rejects with AbortError", async () => {
    installChromeRuntime();
    const posted = [];
    const contentWindow = {
      postMessage: vi.fn((data) => {
        posted.push(data);
      }),
    };
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName) => {
      if (String(tagName).toLowerCase() === "iframe") {
        const frame = {
          style: {},
          isConnected: true,
          contentWindow,
          onload: null,
          onerror: null,
          setAttribute: vi.fn(),
          remove: vi.fn(),
        };
        queueMicrotask(() => frame.onload?.());
        return frame;
      }
      return originalCreateElement(tagName);
    });
    vi.spyOn(document.documentElement, "appendChild").mockImplementation((node) => node);

    const pending = muxTracksLocally(
      "trim-local-cancel",
      [{ mimeType: "video/mp4", blob: new Blob(["video"]) }],
      2.5,
      1.25,
    );
    const rejection = pending.then(
      () => null,
      (error) => error,
    );
    await flushMicrotasks();

    expect(posted[0]).toMatchObject({ action: "mux", startTime: 2.5, duration: 1.25 });
    cancelLocalMux("trim-local-cancel");
    expect(await rejection).toMatchObject({ name: "AbortError" });
    expect(posted.at(-1)).toMatchObject({ action: "cancel" });
    expect(activeMuxWorkers.has("trim-local-cancel")).toBe(false);
  });
});
