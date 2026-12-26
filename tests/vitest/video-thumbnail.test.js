// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  captureThumbnailFrame,
  findPageCoverImage,
  getVideoThumbnail,
} from "../../src/content/video-thumbnail.js";

const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

function makeVideo({ poster = "", src = "https://cdn.example/v.mp4" } = {}) {
  const wrap = document.createElement("div");
  const video = document.createElement("video");
  if (poster) video.setAttribute("poster", poster);
  Object.defineProperty(video, "currentSrc", { value: src, configurable: true });
  video.getBoundingClientRect = () => rect(0, 0, 320, 180);
  wrap.append(video);
  document.body.append(wrap);
  return { wrap, video };
}

function addCover(wrap, src, box = rect(0, 0, 320, 180)) {
  const img = document.createElement("img");
  img.src = src;
  Object.defineProperty(img, "complete", { value: true });
  Object.defineProperty(img, "naturalWidth", { value: 640 });
  img.getBoundingClientRect = () => box;
  wrap.append(img);
  return img;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

it("prefers the poster attribute", () => {
  const { video, wrap } = makeVideo({ poster: "https://cdn.example/poster.jpg" });
  addCover(wrap, "https://cdn.example/cover.jpg");
  expect(getVideoThumbnail(video)).toBe("https://cdn.example/poster.jpg");
});

it("falls back to a cover image that overlays the video", () => {
  const { video, wrap } = makeVideo();
  addCover(wrap, "https://cdn.example/cover.jpg");
  expect(findPageCoverImage(video)).toBe("https://cdn.example/cover.jpg");
});

it("ignores small images such as avatars beside the video", () => {
  const { video, wrap } = makeVideo();
  addCover(wrap, "https://cdn.example/avatar.jpg", rect(0, 0, 32, 32));
  expect(findPageCoverImage(video)).toBe("");
});

it("does not capture a frame before one is decoded and never touches playback", () => {
  const { video } = makeVideo();
  const play = vi.spyOn(video, "play");
  const pause = vi.spyOn(video, "pause");
  expect(captureThumbnailFrame(video)).toBe("");
  expect(play).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();
});

it("returns an empty thumbnail when the canvas is tainted", () => {
  const { video } = makeVideo();
  Object.defineProperty(video, "readyState", { value: 4 });
  Object.defineProperty(video, "videoWidth", { value: 1280 });
  Object.defineProperty(video, "videoHeight", { value: 720 });
  const context = {
    drawImage: () => {
      throw new DOMException("tainted", "SecurityError");
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  expect(captureThumbnailFrame(video)).toBe("");
});
