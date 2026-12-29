import assert from "node:assert/strict";
import test from "node:test";
import { dispatchFrameShortcut } from "../src/background/frame-shortcut.js";
import {
  CAPTURE_FRAME_SHORTCUT,
  FIND_FRAME_CAPTURE_TARGET,
  FRAME_CAPTURE_COMMAND,
  FRAME_STRIP_COMMAND,
  OPEN_FRAME_STRIP_SHORTCUT,
} from "../src/shared/frame-shortcut.js";

test("the frame shortcut dispatches once to the highest-priority video across frames", async () => {
  const sent = [];
  globalThis.chrome = {
    webNavigation: {
      getAllFrames: async () => [
        { frameId: 0, documentId: "main" },
        { frameId: 2, documentId: "player" },
        { frameId: 3, documentId: "unavailable" },
      ],
    },
    tabs: {
      sendMessage: async (tabId, message, options) => {
        sent.push({ tabId, message, options });
        if (options.documentId === "unavailable") throw new Error("No content script");
        if (message.action !== FIND_FRAME_CAPTURE_TARGET) return { ok: true };
        const hovered = options.documentId === "player";
        return {
          ok: true,
          target: {
            videoId: hovered ? "focused" : "another",
            priority: hovered ? 2 : 1,
            area: 500,
          },
        };
      },
    },
  };
  for (const [command, action] of [
    [FRAME_CAPTURE_COMMAND, CAPTURE_FRAME_SHORTCUT],
    [FRAME_STRIP_COMMAND, OPEN_FRAME_STRIP_SHORTCUT],
  ]) {
    sent.length = 0;
    await dispatchFrameShortcut(command, { id: 7 });
    assert.equal(
      sent.filter(({ message }) => message.action === FIND_FRAME_CAPTURE_TARGET).length,
      3,
    );
    assert.deepEqual(
      sent.filter(({ message }) => message.action !== FIND_FRAME_CAPTURE_TARGET),
      [
        {
          tabId: 7,
          message: { action, videoId: "focused" },
          options: { documentId: "player" },
        },
      ],
    );
  }
});
