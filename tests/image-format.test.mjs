import assert from "node:assert/strict";
import test from "node:test";

const {
  getImageDownloadFilename,
  shouldConvertImage,
  convertImageBlobToFormat,
} = await import("../src/content/image-format.js");

const webp = { mimeType: "image/webp", extension: "webp", quality: 0.92 };
const jpg = { mimeType: "image/jpeg", extension: "jpg", quality: 0.92 };

test("skips images already in the chosen format", () => {
  assert.equal(shouldConvertImage({ type: "image/webp" }, webp), false);
  assert.equal(shouldConvertImage({ type: "image/jpeg" }, jpg), false);
  assert.equal(shouldConvertImage({ type: "image/jpg" }, jpg), false);
});

test("converts different raster formats but leaves animated/vector images alone", () => {
  assert.equal(shouldConvertImage({ type: "image/png" }, webp), true);
  assert.equal(shouldConvertImage({ type: "image/gif" }, webp), false);
  assert.equal(shouldConvertImage({ type: "image/svg+xml" }, webp), false);
  assert.equal(shouldConvertImage({ type: "" }, webp, "https://cdn.test/a.png"), true);
  assert.equal(shouldConvertImage({ type: "" }, webp, "https://cdn.test/a.svg"), false);
});

test("download filename always uses the chosen extension", () => {
  assert.equal(
    getImageDownloadFilename("https://cdn.test/panda/photo.PNG?s=x", "webp"),
    "photo.webp",
  );
  assert.equal(getImageDownloadFilename("https://cdn.test/img/a4zVKPSc8gT", "webp").endsWith(".webp"), true);
});

test("conversion draws the full bitmap and encodes with the chosen quality", async () => {
  let encodeArgs;
  globalThis.createImageBitmap = async () => ({
    width: 120,
    height: 80,
    close() {},
  });
  globalThis.document = {
    createElement() {
      return {
        getContext: () => ({ drawImage() {} }),
        toBlob(callback, ...args) {
          encodeArgs = args;
          callback({ size: 10 });
        },
      };
    },
  };

  const result = await convertImageBlobToFormat({ type: "image/png" }, webp);
  assert.equal(result.size, 10);
  assert.deepEqual(encodeArgs, ["image/webp", 0.92]);
});
