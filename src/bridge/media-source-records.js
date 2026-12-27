/**
 * Bookkeeping for page MediaSource objects and the original segment bytes the
 * page appends to their SourceBuffers.
 *
 * Captured bytes are copies kept in page memory, so they must be bounded:
 * - a MediaSource that closes (the player moved to another video, ad, or
 *   source) can never be played again, so its bytes are released as soon as
 *   no download/trim job holds it;
 * - an idle MediaSource stops capturing past a byte budget (long videos, live
 *   streams). Downloads of an overflowed source use original track URLs or the
 *   documented one-pass recording fallback instead of captured bytes.
 */
const MAX_RECENT_RECORDS = 20;
const MAX_TRACK_SOURCES = 64;
export const MAX_IDLE_CAPTURE_BYTES = 1024 * 1024 * 1024;

const mediaSourceRecords = new WeakMap();
const sourceBufferRecords = new WeakMap();
const recentRecords = [];
const disposeListeners = new Set();

/** Notify when a record's captured data is released for good. */
export function onMediaSourceRecordDisposed(listener) {
  disposeListeners.add(listener);
}

export function getMediaSourceRecord(mediaSource) {
  let record = mediaSourceRecords.get(mediaSource);
  if (record) return record;
  record = {
    buffers: [],
    lockCount: 0,
    pendingRevokes: new Set(),
    lastAppendAt: 0,
    capturedBytes: 0,
    overflowed: false,
    retired: false,
    disposed: false,
  };
  mediaSourceRecords.set(mediaSource, record);
  recentRecords.push(record);
  if (recentRecords.length > MAX_RECENT_RECORDS) {
    retireRecord(recentRecords[0]);
  }
  try {
    mediaSource.addEventListener(
      "sourceclose",
      () => {
        // A reattached MediaSource starts a fresh record with new buffers.
        mediaSourceRecords.delete(mediaSource);
        retireRecord(record);
      },
      { once: true },
    );
  } catch {}
  return record;
}

export function trackSourceBuffer(mediaSource, sourceBuffer, mimeType) {
  const record = getMediaSourceRecord(mediaSource);
  const bufferRecord = { mimeType, chunks: [], sources: [] };
  if (!record.disposed) record.buffers.push(bufferRecord);
  sourceBufferRecords.set(sourceBuffer, { bufferRecord, mediaRecord: record });
}

/** Copy appended bytes (the page may reuse its buffer) within the budget. */
export function captureAppendedData(sourceBuffer, data, source) {
  const sourceRecord = sourceBufferRecords.get(sourceBuffer);
  if (!sourceRecord || !data) return;
  const { bufferRecord, mediaRecord } = sourceRecord;
  mediaRecord.lastAppendAt = Date.now();
  if (mediaRecord.disposed) return;
  if (source?.url && !bufferRecord.sources.some((existing) => existing.url === source.url)) {
    bufferRecord.sources.push(source);
    // Only the newest complete source is used for independent downloads.
    if (bufferRecord.sources.length > MAX_TRACK_SOURCES) bufferRecord.sources.shift();
  }
  if (mediaRecord.overflowed) return;
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  if (
    !mediaRecord.lockCount &&
    mediaRecord.capturedBytes + bytes.byteLength > MAX_IDLE_CAPTURE_BYTES
  ) {
    overflowRecord(mediaRecord);
    return;
  }
  bufferRecord.chunks.push(bytes.slice().buffer);
  mediaRecord.capturedBytes += bytes.byteLength;
}

/** Newest live record that a blob: URL without bookkeeping can fall back to. */
export function findLatestCapturedRecord() {
  for (let index = recentRecords.length - 1; index >= 0; index -= 1) {
    const record = recentRecords[index];
    if (record.overflowed && record.buffers.length) return record;
    if (record.buffers.some((buffer) => buffer.chunks.length)) return record;
  }
  return undefined;
}

/** Release a retired record once the last job holding it has finished. */
export function disposeIfIdle(record) {
  if (!record || record.disposed || !record.retired || record.lockCount > 0) return;
  record.disposed = true;
  for (const buffer of record.buffers) {
    buffer.chunks.length = 0;
    buffer.sources.length = 0;
  }
  record.buffers = [];
  record.capturedBytes = 0;
  removeFromRecent(record);
  for (const listener of disposeListeners) {
    try {
      listener(record);
    } catch {}
  }
}

function retireRecord(record) {
  if (!record) return;
  record.retired = true;
  removeFromRecent(record);
  disposeIfIdle(record);
}

function overflowRecord(record) {
  record.overflowed = true;
  for (const buffer of record.buffers) buffer.chunks.length = 0;
  record.capturedBytes = 0;
}

function removeFromRecent(record) {
  const index = recentRecords.indexOf(record);
  if (index !== -1) recentRecords.splice(index, 1);
}
