import { describe, expect, it } from "vitest";

import { buildBrowserDownloadOptions } from "../../src/background/download-options.js";

describe("buildBrowserDownloadOptions Save As contract", () => {
  it("omits filename when Save As is requested so the native dialog remembers its folder", () => {
    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        filename: "Clips/clip.mp4",
        saveAs: true,
      }),
    ).toEqual({
      url: "https://cdn.test/clip.mp4",
      saveAs: true,
      conflictAction: "overwrite",
    });
  });

  it("includes filename and coerces non-true saveAs to false for normal downloads", () => {
    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        filename: "Clips/clip.mp4",
        saveAs: false,
      }),
    ).toEqual({
      url: "https://cdn.test/clip.mp4",
      saveAs: false,
      conflictAction: "overwrite",
      filename: "Clips/clip.mp4",
    });

    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        filename: "clip.mp4",
        saveAs: "yes",
      }),
    ).toEqual({
      url: "https://cdn.test/clip.mp4",
      saveAs: false,
      conflictAction: "overwrite",
      filename: "clip.mp4",
    });
  });

  it("omits empty or non-string filenames and preserves custom conflict actions", () => {
    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        filename: "",
        saveAs: false,
        conflictAction: "uniquify",
      }),
    ).toEqual({
      url: "https://cdn.test/clip.mp4",
      saveAs: false,
      conflictAction: "uniquify",
    });

    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        filename: 42,
        saveAs: false,
      }),
    ).not.toHaveProperty("filename");

    expect(
      buildBrowserDownloadOptions({
        url: "https://cdn.test/clip.mp4",
        saveAs: false,
      }),
    ).not.toHaveProperty("filename");
  });
});
