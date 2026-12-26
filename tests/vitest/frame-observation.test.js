// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { ensurePresentedFrame } from "../../src/content/canvas-draw.js";

afterEach(() => vi.useRealTimers());

it.each([true, false])(
  "never seeks or changes playback while awaiting a frame (paused=%s)",
  async (paused) => {
    vi.useFakeTimers();
    const video = new EventTarget();
    const seek = vi.fn();
    Object.defineProperty(video, "currentTime", { get: () => 10, set: seek });
    Object.assign(video, {
      paused,
      readyState: 1,
      duration: Infinity,
      play: vi.fn(),
      pause: vi.fn(),
      requestVideoFrameCallback: vi.fn(() => 7),
      cancelVideoFrameCallback: vi.fn(),
    });
    const remove = vi.spyOn(video, "removeEventListener");
    const waiting = ensurePresentedFrame(video, true);
    await vi.runAllTimersAsync();
    await waiting;
    expect(seek).not.toHaveBeenCalled();
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
    expect(remove).toHaveBeenCalledWith("loadeddata", expect.any(Function));
    expect(remove).toHaveBeenCalledWith("error", expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  },
);
