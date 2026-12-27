import { describe, expect, it } from "vitest";
import {
  MAX_IDLE_CAPTURE_BYTES,
  captureAppendedData,
  disposeIfIdle,
  findLatestCapturedRecord,
  getMediaSourceRecord,
  onMediaSourceRecordDisposed,
  trackSourceBuffer,
} from "../../src/bridge/media-source-records.js";

const disposed = [];
onMediaSourceRecordDisposed((record) => disposed.push(record));

function openSource(mimeType = "video/mp4") {
  const mediaSource = new EventTarget();
  const sourceBuffer = {};
  trackSourceBuffer(mediaSource, sourceBuffer, mimeType);
  return { mediaSource, sourceBuffer, record: getMediaSourceRecord(mediaSource) };
}

describe("MediaSource capture memory", () => {
  it("copies appended bytes so later page reuse cannot corrupt them", () => {
    const { sourceBuffer, record } = openSource();
    const data = new Uint8Array([1, 2, 3]);
    captureAppendedData(sourceBuffer, data, { url: "https://cdn.test/a" });
    data[0] = 9;
    expect(new Uint8Array(record.buffers[0].chunks[0])).toEqual(new Uint8Array([1, 2, 3]));
    expect(record.capturedBytes).toBe(3);
    expect(findLatestCapturedRecord()).toBe(record);
  });

  it("releases captured bytes as soon as an idle MediaSource closes", () => {
    const { mediaSource, sourceBuffer, record } = openSource();
    captureAppendedData(sourceBuffer, new Uint8Array(16));
    mediaSource.dispatchEvent(new Event("sourceclose"));
    expect(record.disposed).toBe(true);
    expect(record.buffers).toEqual([]);
    expect(disposed).toContain(record);
    expect(findLatestCapturedRecord()).not.toBe(record);
    // A late append from a detached SourceBuffer must not grow memory again.
    captureAppendedData(sourceBuffer, new Uint8Array(16));
    expect(record.capturedBytes).toBe(0);
  });

  it("keeps a closed MediaSource's bytes until the job holding it finishes", () => {
    const { mediaSource, sourceBuffer, record } = openSource();
    captureAppendedData(sourceBuffer, new Uint8Array(8));
    record.lockCount = 1;
    mediaSource.dispatchEvent(new Event("sourceclose"));
    expect(record.disposed).toBe(false);
    expect(record.buffers[0].chunks).toHaveLength(1);
    record.lockCount = 0;
    disposeIfIdle(record);
    expect(record.disposed).toBe(true);
  });

  it("stops capturing an idle source past the budget but never during a job", () => {
    const { sourceBuffer, record } = openSource();
    record.capturedBytes = MAX_IDLE_CAPTURE_BYTES - 4;
    record.lockCount = 1;
    captureAppendedData(sourceBuffer, new Uint8Array(8));
    expect(record.overflowed).toBe(false);
    record.lockCount = 0;
    captureAppendedData(sourceBuffer, new Uint8Array(8));
    expect(record.overflowed).toBe(true);
    expect(record.buffers[0].chunks).toEqual([]);
    expect(record.capturedBytes).toBe(0);
    captureAppendedData(sourceBuffer, new Uint8Array(8), { url: "https://cdn.test/b" });
    expect(record.buffers[0].chunks).toEqual([]);
    expect(record.buffers[0].sources.at(-1).url).toBe("https://cdn.test/b");
    // An overflowed source is still found so its download uses the fallback.
    expect(findLatestCapturedRecord()).toBe(record);
  });

  it("bounds the remembered source URLs per track", () => {
    const { sourceBuffer, record } = openSource();
    for (let index = 0; index < 200; index += 1) {
      captureAppendedData(sourceBuffer, new Uint8Array(1), { url: `https://cdn.test/${index}` });
    }
    expect(record.buffers[0].sources.length).toBeLessThanOrEqual(64);
    expect(record.buffers[0].sources.at(-1).url).toBe("https://cdn.test/199");
  });

  it("retires the oldest idle records beyond the recent-record limit", () => {
    const first = openSource();
    captureAppendedData(first.sourceBuffer, new Uint8Array(4));
    for (let index = 0; index < 25; index += 1) openSource();
    expect(first.record.disposed).toBe(true);
  });
});
