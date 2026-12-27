import { describe, expect, it, vi } from "vitest";
import {
  isJobActiveInTab,
  isJobClaimedByPort,
  isJobStillOwned,
} from "../../src/background/job-liveness.js";
import { BLOB_JOB_ACTIVE_ACTION } from "../../src/shared/events.js";

function stubTabs(reply) {
  const runtime = { lastError: undefined };
  const sendMessage = vi.fn((tabId, message, callback) => reply(runtime, callback, message));
  vi.stubGlobal("chrome", { runtime, tabs: { sendMessage } });
  return sendMessage;
}

describe("persisted trim job liveness", () => {
  it("treats a job claimed by a connected port as owned without probing the tab", async () => {
    const sendMessage = stubTabs(() => {});
    const ports = new Map([
      [{}, new Set(["other"])],
      [{}, new Set(["trim-1"])],
    ]);
    expect(isJobClaimedByPort(ports, "trim-1")).toBe(true);
    await expect(isJobStillOwned(ports, { jobId: "trim-1", tabId: 4 })).resolves.toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("keeps a job the source tab still reports as recording", async () => {
    const sendMessage = stubTabs((_runtime, callback) => callback({ ok: true, active: true }));
    await expect(isJobStillOwned(new Map(), { jobId: "trim-1", tabId: 4 })).resolves.toBe(true);
    expect(sendMessage).toHaveBeenCalledWith(
      4,
      { action: BLOB_JOB_ACTIVE_ACTION, jobId: "trim-1" },
      expect.any(Function),
    );
  });

  it("recovers a job when no frame in the tab answers", async () => {
    stubTabs((runtime, callback) => {
      runtime.lastError = { message: "Receiving end does not exist." };
      callback(undefined);
      runtime.lastError = undefined;
    });
    await expect(isJobActiveInTab(4, "trim-1")).resolves.toBe(false);
  });

  it("recovers a job whose tab never answers within the timeout", async () => {
    vi.useFakeTimers();
    stubTabs(() => {});
    const result = isJobActiveInTab(4, "trim-1", 50);
    vi.advanceTimersByTime(60);
    await expect(result).resolves.toBe(false);
    vi.useRealTimers();
  });

  it("recovers a job without a valid source tab", async () => {
    const sendMessage = stubTabs(() => {});
    await expect(isJobStillOwned(new Map(), { jobId: "trim-1" })).resolves.toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
