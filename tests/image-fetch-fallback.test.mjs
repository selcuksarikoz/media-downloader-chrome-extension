import assert from "node:assert/strict";
import test from "node:test";

let calls = [];
let messages = [];
let portHandler = null;
let fetchResults = [];

globalThis.location = { origin: "https://page.test" };
globalThis.chrome = {
  runtime: {
    sendMessage(message, callback) {
      messages.push(message.action);
      callback({ ok: true });
    },
    connect() {
      const listeners = [];
      const port = {
        onMessage: { addListener: (fn) => listeners.push(fn) },
        onDisconnect: { addListener: () => {} },
        postMessage: () => {},
        disconnect: () => {},
      };
      portHandler = (response) => listeners.forEach((fn) => fn(response));
      return port;
    },
  },
};
globalThis.fetch = async () => {
  const next = fetchResults.shift();
  if (next instanceof Error) throw next;
  return next;
};

const { fetchImageBlob } = await import("../src/content/media-fetch.js");

test("page fetch is used directly when CORS allows it", async () => {
  calls = [];
  messages = [];
  fetchResults = [{ ok: true, blob: async () => "page-blob" }];

  const blob = await fetchImageBlob("https://cdn.test/x.png");
  assert.equal(blob, "page-blob");
  assert.deepEqual(messages, [], "no worker round trip is needed");
  assert.equal(fetchResults.length, 0);
});

test("a CORS failure retries in the page with an injected ACAO rule", async () => {
  messages = [];
  fetchResults = [
    new TypeError("Failed to fetch"),
    { ok: true, blob: async () => "cors-blob" },
  ];

  const blob = await fetchImageBlob("https://cdn.test/y.png");
  assert.equal(blob, "cors-blob");
  assert.deepEqual(messages, ["prepareCorsFetch", "releaseCorsFetch"]);
  assert.equal(fetchResults.length, 0, "the second page fetch consumed its response");
});

test("when both page fetches fail the worker port is the last fallback", async () => {
  messages = [];
  fetchResults = [new TypeError("Failed to fetch"), new Error("Still blocked")];

  const pending = fetchImageBlob("https://cdn.test/z.png");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(portHandler, "a worker port was opened");
  portHandler({ ok: true, mimeType: "image/png", data: "AQID" });

  const blob = await pending;
  assert.equal(blob.type, "image/png");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.deepEqual(messages, ["prepareCorsFetch", "releaseCorsFetch"]);
});
