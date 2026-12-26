// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("../../src/content/capture-core.js", () => ({ captureVideoFrame: vi.fn() }));
vi.mock("../../src/content/toast.js", () => ({ showToast: vi.fn() }));
import { captureVideoFrame } from "../../src/content/capture-core.js";
import { previewMedia } from "../../src/content/media-download.js";

beforeEach(() => {
  captureVideoFrame
    .mockReset()
    .mockResolvedValue({ blobUrl: "blob:frame", dataUrl: "data:image/png;base64,AAAA" });
  vi.stubGlobal("chrome", {
    runtime: { sendMessage: vi.fn((message, callback) => callback({ ok: true })) },
  });
  URL.revokeObjectURL = vi.fn();
});

it("sends only the encoded current frame and retains its object URL until the tab responds", async () => {
  let respond;
  chrome.runtime.sendMessage.mockImplementation((message, callback) => {
    respond = callback;
  });
  const video = { tagName: "VIDEO", src: "blob:stream", currentTime: 9.5 };
  const result = previewMedia(video);
  await vi.waitFor(() => expect(respond).toBeTypeOf("function"));
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
    { action: "preview", url: "data:image/png;base64,AAAA" },
    expect.any(Function),
  );
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  respond({ ok: true });
  await result;
  expect(captureVideoFrame).toHaveBeenCalledWith(video);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:frame");
});

it.each(["runtime", "response", "invalid-frame"])(
  "reports %s failures and releases the temporary frame URL",
  async (failure) => {
    if (failure === "runtime") chrome.runtime.lastError = { message: "Extension disconnected" };
    if (failure === "response")
      chrome.runtime.sendMessage.mockImplementation((_, cb) =>
        cb({ ok: false, error: "Tab creation failed" }),
      );
    if (failure === "invalid-frame")
      captureVideoFrame.mockResolvedValue({ blobUrl: "blob:frame", dataUrl: "blob:frame" });
    await expect(previewMedia({ tagName: "VIDEO" })).rejects.toThrow();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:frame");
    if (failure === "invalid-frame") expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  },
);
