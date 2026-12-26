// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const mux = vi.hoisted(() => ({
  muxTracksIndependently: vi.fn(),
  muxTracksLocally: vi.fn(),
  releaseMuxUrl: vi.fn(),
}));
vi.mock("../../src/content/blob-mux.js", () => mux);

import "../../src/content/blob-store.js";
import { BLOB_MUX_EVENT, BLOB_MUX_RESULT_EVENT } from "../../src/content/constants.js";
import { canceledBlobJobs, setBlobStorePort } from "../../src/content/state.js";
import { handleBlobStoreAction } from "../../src/background/blob-store-actions.js";

let messages;
beforeEach(() => {
  vi.clearAllMocks();
  canceledBlobJobs.clear();
  setBlobStorePort(null);
  messages = [];
  let reply;
  vi.stubGlobal("chrome", {
    runtime: {
      connect: () => ({
        onDisconnect: { addListener() {} },
        onMessage: {
          addListener(listener) {
            reply = listener;
          },
        },
        postMessage(message) {
          messages.push(message);
          reply({ requestId: message.requestId, ok: true });
        },
      }),
      sendMessage: vi.fn((_message, callback) => callback({ ok: true })),
    },
  });
  mux.muxTracksIndependently.mockResolvedValue(undefined);
  mux.muxTracksLocally.mockResolvedValue({ url: "blob:test/muxed", extension: "mp4" });
});

function requestMux(tracks) {
  return new Promise((resolve) => {
    window.addEventListener(BLOB_MUX_RESULT_EVENT, (event) => resolve(event.detail), {
      once: true,
    });
    window.dispatchEvent(
      new CustomEvent(BLOB_MUX_EVENT, {
        detail: {
          requestId: "request",
          videoId: "video",
          filename: "clip.mp4",
          tracks,
          startTime: 1,
          duration: 0.8,
        },
      }),
    );
  });
}

describe("completed mux persistence", () => {
  it("releases a remote-source job only after its download succeeds", async () => {
    let finish;
    mux.muxTracksIndependently.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const result = requestMux([{ url: "https://cdn.test/video.mp4", mimeType: "video/mp4" }]);
    expect(messages).toEqual([]);
    finish();
    expect(await result).toMatchObject({ ok: true });
    expect(messages).toEqual([expect.objectContaining({ action: "release", jobId: "video" })]);
    expect(mux.muxTracksIndependently).toHaveBeenCalledWith(
      "video",
      "clip.mp4",
      expect.any(Array),
      1,
      0.8,
    );
  });

  it("releases a locally muxed job after Chrome accepts the download", async () => {
    expect(await requestMux([{ blob: new Blob(["video"]), mimeType: "video/mp4" }])).toMatchObject({
      ok: true,
    });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ action: "downloadMuxUrl" }),
      expect.any(Function),
    );
    expect(messages).toEqual([expect.objectContaining({ action: "release", jobId: "video" })]);
  });

  it("keeps failed jobs for the existing error/cancellation cleanup path", async () => {
    mux.muxTracksIndependently.mockRejectedValue(new Error("fetch failed"));
    expect(await requestMux([{ url: "https://cdn.test/video.mp4" }])).toMatchObject({
      ok: false,
      error: "fetch failed",
    });
    expect(messages).toEqual([]);
  });

  it("deletes completed mux storage without starting another download", async () => {
    const store = {
      getJobMeta: vi.fn(async () => ({ status: "recording" })),
      deleteJob: vi.fn(),
      downloadJob: vi.fn(),
    };
    await handleBlobStoreAction({ action: "release", jobId: "video" }, 1, store);
    expect(store.deleteJob).toHaveBeenCalledWith("video");
    expect(store.downloadJob).not.toHaveBeenCalled();
  });

  it("retains cancellation tombstones against late completion messages", async () => {
    const store = {
      getJobMeta: vi.fn(async () => ({ status: "canceled" })),
      deleteJob: vi.fn(),
      downloadJob: vi.fn(),
    };
    await handleBlobStoreAction({ action: "release", jobId: "video" }, 1, store);
    await handleBlobStoreAction(
      { action: "finalize", jobId: "video", blob: new Blob(["late chunk"]) },
      1,
      store,
    );
    expect(store.deleteJob).not.toHaveBeenCalled();
    expect(store.downloadJob).not.toHaveBeenCalled();
  });
});
