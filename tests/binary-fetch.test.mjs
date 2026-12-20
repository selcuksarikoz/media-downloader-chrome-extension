import assert from "node:assert/strict";
import test from "node:test";

import { arrayBufferToBase64, base64ToUint8Array } from "../src/shared/binary.js";

test("round-trips binary data larger than the base64 chunk size", () => {
  const bytes = new Uint8Array(70_000);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = index % 251;
  }
  const encoded = arrayBufferToBase64(bytes.buffer);
  assert.deepEqual(base64ToUint8Array(encoded), bytes);
  assert.deepEqual(base64ToUint8Array(arrayBufferToBase64(bytes)), bytes);
});

test("rejects non-string base64 payloads", () => {
  assert.throws(() => base64ToUint8Array({}), TypeError);
});

test("background image fetches decode the base64 port payload into a Blob", async () => {
  const listeners = [];
  globalThis.chrome = {
    runtime: {
      connect() {
        return {
          onMessage: { addListener: (fn) => listeners.push(fn) },
          onDisconnect: { addListener: () => {} },
          postMessage(message) {
            assert.equal(message.action, "fetchMedia");
            queueMicrotask(() => {
              for (const listener of listeners) {
                listener({
                  ok: true,
                  mimeType: "image/png",
                  data: arrayBufferToBase64(new Uint8Array([1, 2, 3, 4])),
                });
              }
            });
          },
          disconnect() {},
        };
      },
    },
  };
  const { fetchImageBlobViaBackground } = await import("../src/content/media-fetch.js");
  const blob = await fetchImageBlobViaBackground("https://cdn.test/a.png");
  assert.equal(blob.type, "image/png");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array([1, 2, 3, 4]));
});
