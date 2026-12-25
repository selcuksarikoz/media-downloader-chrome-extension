// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchImageBlob, fetchImageBlobViaBackground } from "../../src/content/media-fetch.js";
import { FETCH_MEDIA_PORT_NAME } from "../../src/content/constants.js";

let workerMessages;
let runtimeState;

function installChrome({ sendMessage, connect } = {}) {
  runtimeState = { lastError: null };
  const runtime = {
    get lastError() {
      return runtimeState.lastError;
    },
    set lastError(value) {
      runtimeState.lastError = value;
    },
    sendMessage: vi.fn((message, callback) => {
      workerMessages.push(message);
      if (sendMessage) {
        sendMessage(message, callback);
        return;
      }
      callback?.({ ok: true });
    }),
    connect: vi.fn(
      connect ||
        (() => {
          let listener;
          let disconnectListener;
          const port = {
            onMessage: {
              addListener(fn) {
                listener = fn;
              },
            },
            onDisconnect: {
              addListener(fn) {
                disconnectListener = fn;
              },
            },
            postMessage(message) {
              workerMessages.push(message);
              listener?.({ ok: true, mimeType: "image/png", data: "AQIDBA==" });
            },
            disconnect: vi.fn(() => disconnectListener?.()),
          };
          return port;
        }),
    ),
  };
  vi.stubGlobal("chrome", { runtime });
  return runtime;
}

function createPortResponder(responses, { disconnectAfter = true } = {}) {
  return () => {
    let listener;
    let disconnectListener;
    const port = {
      onMessage: {
        addListener(fn) {
          listener = fn;
        },
      },
      onDisconnect: {
        addListener(fn) {
          disconnectListener = fn;
        },
      },
      postMessage(message) {
        workerMessages.push(message);
        const response = responses.shift();
        if (response) listener?.(response);
        if (disconnectAfter) disconnectListener?.();
      },
      disconnect: vi.fn(),
    };
    return port;
  };
}

beforeEach(() => {
  workerMessages = [];
  runtimeState = { lastError: null };
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchImageBlob fallback chain", () => {
  it("fetches the page URL with credentials first and does not touch the worker", async () => {
    const blob = new Blob(["image"], { type: "image/png" });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      blob: async () => blob,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const runtime = installChrome();

    const result = await fetchImageBlob("https://cdn.test/img/photo.png");

    expect(result).toBe(blob);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://cdn.test/img/photo.png");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
    });
    expect(runtime.sendMessage).not.toHaveBeenCalled();
    expect(runtime.connect).not.toHaveBeenCalled();
  });

  it("uses the worker CORS-bypass fetch and always releases the rule after success", async () => {
    const blob = new Blob(["bypassed"], { type: "image/jpeg" });
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true, blob: async () => blob });
    vi.stubGlobal("fetch", fetchMock);
    const runtime = installChrome();

    const result = await fetchImageBlob("https://cdn.test/img/hotlink.jpg");

    expect(result).toBe(blob);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runtime.sendMessage).toHaveBeenCalledTimes(2);
    const prepare = runtime.sendMessage.mock.calls[0][0];
    expect(prepare).toMatchObject({
      action: "prepareCorsFetch",
      url: "https://cdn.test/img/hotlink.jpg",
      origin: "https://page.test",
    });
    expect(prepare.requestId).toEqual(expect.any(String));
    expect(runtime.sendMessage.mock.calls[1][0]).toEqual({
      action: "releaseCorsFetch",
      requestId: prepare.requestId,
    });
    expect(runtime.connect).not.toHaveBeenCalled();
  });

  it("releases the CORS rule even when the bypass fetch fails before using the background port", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const runtime = installChrome({
      connect: createPortResponder([{ ok: true, mimeType: "image/webp", data: "AQID" }]),
    });

    const result = await fetchImageBlob("https://cdn.test/img/hotlink.webp");

    expect(result).toBeInstanceOf(Blob);
    expect(result.type).toBe("image/webp");
    expect(Array.from(new Uint8Array(await result.arrayBuffer()))).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(runtime.sendMessage.mock.calls.map((call) => call[0].action)).toEqual([
      "prepareCorsFetch",
      "releaseCorsFetch",
    ]);
    expect(runtime.connect).toHaveBeenCalledWith({ name: FETCH_MEDIA_PORT_NAME });
    expect(workerMessages.at(-1)).toEqual({
      action: "fetchMedia",
      url: "https://cdn.test/img/hotlink.webp",
    });
  });

  it("goes straight to the background port for sandboxed documents with opaque origins", async () => {
    vi.stubGlobal("origin", "null");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const runtime = installChrome({
      connect: createPortResponder([{ ok: true, mimeType: "image/png", data: "AQID" }]),
    });

    const result = await fetchImageBlob("https://cdn.test/img/photo.png");

    expect(result.type).toBe("image/png");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(runtime.sendMessage).not.toHaveBeenCalled();
    expect(runtime.connect).toHaveBeenCalledTimes(1);
  });

  it("rejects when all three fetch paths fail", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    installChrome({
      connect: createPortResponder([{ ok: false, error: "Background fetch failed." }]),
    });

    await expect(fetchImageBlob("https://cdn.test/img/blocked.png")).rejects.toThrow(
      "Background fetch failed.",
    );
  });

  it("treats non-OK HTTP responses as failures before falling back", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 403, blob: async () => new Blob() })
      .mockResolvedValueOnce({ ok: false, status: 403, blob: async () => new Blob() });
    vi.stubGlobal("fetch", fetchMock);
    installChrome({
      connect: createPortResponder([{ ok: true, mimeType: "image/png", data: "AQID" }]),
    });

    const result = await fetchImageBlob("https://cdn.test/img/forbidden.png");

    expect(result.size).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("fetchImageBlobViaBackground", () => {
  it("rejects invalid base64 data and disconnects the port", async () => {
    let disconnect = vi.fn();
    const runtime = installChrome({
      connect: () => {
        let listener;
        const port = {
          onMessage: {
            addListener(fn) {
              listener = fn;
            },
          },
          onDisconnect: { addListener() {} },
          postMessage() {
            listener?.({ ok: true, mimeType: "image/png", data: "!!!not-base64!!!" });
          },
          disconnect,
        };
        return port;
      },
    });

    await expect(fetchImageBlobViaBackground("https://cdn.test/a.png")).rejects.toThrow(
      "Background fetch returned invalid image data.",
    );
    expect(runtime.connect).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("rejects with the runtime lastError when the port disconnects", async () => {
    installChrome({
      connect: () => {
        let disconnectListener;
        const runtime = chrome.runtime;
        return {
          onMessage: { addListener() {} },
          onDisconnect: {
            addListener(fn) {
              disconnectListener = fn;
            },
          },
          postMessage() {
            runtime.lastError = { message: "Receiving end does not exist." };
            disconnectListener?.();
          },
          disconnect: vi.fn(),
        };
      },
    });

    await expect(fetchImageBlobViaBackground("https://cdn.test/a.png")).rejects.toThrow(
      "Receiving end does not exist.",
    );
  });

  it("rejects with a connection-closed error when the port disconnects without lastError", async () => {
    installChrome({
      connect: () => {
        let disconnectListener;
        return {
          onMessage: { addListener() {} },
          onDisconnect: {
            addListener(fn) {
              disconnectListener = fn;
            },
          },
          postMessage() {
            disconnectListener?.();
          },
          disconnect: vi.fn(),
        };
      },
    });

    await expect(fetchImageBlobViaBackground("https://cdn.test/a.png")).rejects.toThrow(
      "Background fetch connection closed.",
    );
  });

  it("rejects when chrome.runtime.connect throws or is missing", async () => {
    installChrome({
      connect: () => {
        throw new Error("No connection.");
      },
    });
    await expect(fetchImageBlobViaBackground("https://cdn.test/a.png")).rejects.toThrow(
      "No connection.",
    );
    vi.stubGlobal("chrome", {});
    await expect(fetchImageBlobViaBackground("https://cdn.test/a.png")).rejects.toThrow();
  });

  it("times out a stalled background fetch and disconnects it", async () => {
    vi.useFakeTimers();
    const disconnect = vi.fn();
    installChrome({
      connect: () => ({
        onMessage: { addListener() {} },
        onDisconnect: { addListener() {} },
        postMessage() {},
        disconnect,
      }),
    });

    const pending = fetchImageBlobViaBackground("https://cdn.test/slow.png");
    const rejection = pending.then(
      () => null,
      (error) => error,
    );
    await vi.advanceTimersByTimeAsync(15_000);

    expect(await rejection).toMatchObject({ message: "Image fetch timed out." });
    expect(disconnect).toHaveBeenCalled();
  });
});
