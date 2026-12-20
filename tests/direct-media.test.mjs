import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDirectMediaItems,
  buildDirectVideoItems,
  getDirectMediaFilename,
  getDirectMediaTypeFromUrl,
} from "../src/shared/direct-media.js";
import { getImageFormatLabel } from "../src/content/lightbox-source.js";
import { isSameOriginUrl } from "../src/content/page-context.js";

test("detects image, video, and audio URLs by extension regardless of query or case", () => {
  assert.equal(
    getDirectMediaTypeFromUrl(
      "https://sweetbonanza.cuckcapital.cr/panda/522609e5-1583-4b84-91b9-214267e4491c.jpg?s=token",
    ),
    "image",
  );
  assert.equal(getDirectMediaTypeFromUrl("https://cdn.test/clip.MP4?x=1"), "video");
  assert.equal(getDirectMediaTypeFromUrl("https://cdn.test/sound.mp3"), "audio");
  assert.equal(getDirectMediaTypeFromUrl("https://cdn.test/page.html"), null);
  assert.equal(getDirectMediaTypeFromUrl("chrome://extensions"), null);
});

test("builds direct media entries for sandboxed media frames", () => {
  const imageUrl =
    "https://sweetbonanza.cuckcapital.cr/panda/522609e5-1583-4b84-91b9-214267e4491c.jpg?s=token";
  const items = buildDirectMediaItems(
    [
      { frameId: 0, url: "https://example.test/watch" },
      { frameId: 7, url: imageUrl },
      { frameId: 8, url: imageUrl },
      { frameId: 9, url: "about:blank" },
    ],
    "Example page",
  );
  assert.equal(items.length, 1, "duplicate frame URLs are listed once");
  assert.equal(items[0].direct, true);
  assert.equal(items[0].directUrl, imageUrl);
  assert.equal(items[0].mediaType, "image");
  assert.equal(items[0].frameId, 7);
  assert.equal(items[0].title, "522609e5-1583-4b84-91b9-214267e4491c.jpg");
  assert.equal(items[0].pageTitle, "Example page");
  assert.equal(items[0].sourceLabel, "sweetbonanza.cuckcapital.cr");
});

test("popup direct list keeps videos only", () => {
  const items = buildDirectVideoItems(
    [
      { frameId: 0, url: "https://cdn.test/photo.jpg" },
      { frameId: 1, url: "https://cdn.test/clip.mp4?token=1" },
      { frameId: 2, url: "https://cdn.test/sound.mp3" },
    ],
    "Example",
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].mediaType, "video");
  assert.equal(items[0].title, "clip.mp4");
});

test("decodes filenames without trusting URL path characters", () => {
  assert.equal(getDirectMediaFilename("https://cdn.test/a%20b.jpg"), "a_b.jpg");
  assert.equal(getDirectMediaFilename("https://cdn.test/path/"), "");
});

test("formats lightbox image labels from content type or URL", () => {
  assert.equal(getImageFormatLabel({ contentType: "image/jpeg" }), "JPG");
  assert.equal(getImageFormatLabel({ contentType: "image/png; charset=binary" }), "PNG");
  assert.equal(getImageFormatLabel({ url: "https://cdn.test/a.webp?x=1" }), "WebP");
  assert.equal(getImageFormatLabel({ url: "https://cdn.test/photo" }), "JPG");
});

test("detects same-origin image URLs for metadata probing", () => {
  const previousLocation = globalThis.location;
  globalThis.location = { origin: "https://page.test" };
  try {
    assert.equal(isSameOriginUrl("https://page.test/a.jpg"), true);
    assert.equal(isSameOriginUrl("https://cdn.test/a.jpg"), false);
    assert.equal(isSameOriginUrl("not a url"), false);
  } finally {
    globalThis.location = previousLocation;
  }
});
