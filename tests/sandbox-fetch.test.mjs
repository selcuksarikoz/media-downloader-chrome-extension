import assert from "node:assert/strict";
import test from "node:test";

globalThis.origin = "null";
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  throw new TypeError("CORS should not be attempted");
};
globalThis.chrome = {
  runtime: {
    connect() {
      const listeners = [];
      return {
        onMessage: { addListener: (fn) => listeners.push(fn) },
        onDisconnect: { addListener: () => {} },
        postMessage(message) {
          assert.equal(message.action, "fetchMedia");
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({ ok: true, mimeType: "image/png", data: "AQID" });
            }
          });
        },
        disconnect() {},
      };
    },
  },
};

const { fetchImageBlob } = await import("../src/content/media-fetch.js");

test("sandboxed documents fetch images through the worker without page CORS requests", async () => {
  fetchCalls = 0;
  const blob = await fetchImageBlob("https://cdn.test/x.png");
  assert.equal(fetchCalls, 0);
  assert.equal(blob.type, "image/png");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array([1, 2, 3]));
});
