import { describe, expect, it } from "vitest";

import {
  buildBrowserDownloadOptions,
  hasUrlBasename,
} from "../../src/background/download-options.js";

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

describe("hasUrlBasename", () => {
  it("recognizes HTTP(S) URLs that carry their own filename", () => {
    expect(hasUrlBasename("https://cdn.test/img/photo.jpg?size=orig")).toBe(true);
    expect(hasUrlBasename("https://cdn.test/img/a4zVKPSc8gT")).toBe(true);
    expect(hasUrlBasename("http://cdn.test/clip.mp4")).toBe(true);
  });

  it("returns false for root paths, dot segments, and non-HTTP URLs", () => {
    expect(hasUrlBasename("https://cdn.test/")).toBe(false);
    expect(hasUrlBasename("https://cdn.test/?id=123")).toBe(false);
    expect(hasUrlBasename("https://cdn.test/img/")).toBe(false);
    expect(hasUrlBasename("blob:https://cdn.test/1234")).toBe(false);
    expect(hasUrlBasename("data:image/png;base64,AAAA")).toBe(false);
    expect(hasUrlBasename("")).toBe(false);
  });
});
