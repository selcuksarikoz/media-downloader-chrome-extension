import { buildBrowserDownloadOptions } from "./src/background/download-options.js";
import {
  canFetchWithReferrer,
  fetchMediaWithReferrer,
  fetchWithReferer,
  probeHotlinkProtection,
} from "./src/background/hotlink-download.js";
import {
  prepareCorsFetch,
  releaseCorsFetch,
} from "./src/background/cors-fetch.js";
import { clearStaleHeaderRules } from "./src/background/dnr-headers.js";
import {
  hasForbiddenFolder,
  replaceFileExtension as replaceExtension,
  readBlobAsDataUrl,
} from "./src/shared/utils.js";
import {
  FETCH_MEDIA_PORT_NAME as FETCH_PORT,
  BLOB_STORE_PORT_NAME as BLOB_STORE_PORT,
} from "./src/shared/events.js";

const DB_NAME = "imd-blob-store";
const DB_VERSION = 1;
const META_STORE = "jobs";
const CHUNK_STORE = "chunks";

const portJobSets = new Map();
const activeBlobUrls = new Map();
const activePreparedDownloads = new Map();
const downloadProgressTimers = new Map();
const downloadFocusTargets = new Map();
const DIRECT_DOWNLOAD_STORAGE_KEY = "activeDirectDownloads";
let directDownloadPersistQueue = Promise.resolve();
const OFFSCREEN_DOCUMENT_PATH = "ffmpeg/ffmpeg-offscreen.html";
let creatingOffscreenDocument = null;

clearStaleHeaderRules();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === "background" && message.action === "independentMuxProgress") {
    if (message.tabId) {
      chrome.tabs
        .sendMessage(message.tabId, {
          action: "independentMuxProgress",
          videoId: message.videoId,
          message: message.message,
          progress: message.progress,
        })
        .catch(() => {});
    }
    return;
  }
  if (message?.target === "background" && message.action === "independentMuxResult") {
    handleIndependentMuxResult(message);
    return;
  }
  if (message?.action === "startIndependentMux") {
    startIndependentMux(message, sender.tab?.id)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.action === "cancelIndependentMux") {
    ensureOffscreenDocument()
      .then(() =>
        chrome.runtime.sendMessage({
          target: "ffmpeg-offscreen",
          action: "cancelIndependentMux",
          muxId: message.muxId,
        }),
      )
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.action === "prepareCorsFetch") {
    prepareCorsFetch(message.requestId, message.url, message.origin)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.action === "releaseCorsFetch") {
    if (typeof message.requestId !== "string" || !message.requestId) {
      sendResponse({ ok: false, error: "CORS fetch request id is required." });
      return;
    }
    releaseCorsFetch(message.requestId);
    sendResponse({ ok: true });
    return;
  }
  if (message?.action === "captureTab") {
    chrome.tabs.captureVisibleTab(sender.tab?.windowId, { format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError || !dataUrl) {
        sendResponse({
          ok: false,
          error: chrome.runtime.lastError?.message || "Tab capture failed.",
        });
        return;
      }
      sendResponse({ ok: true, dataUrl });
    });
    return true;
  }
  if (message.action === "downloadMuxUrl") {
    downloadPreparedUrl(message, sender.tab?.id)
      .then((downloadId) => sendResponse({ ok: true, downloadId }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.action === "downloadImageBlob") {
    saveImageBlob(message, sender.tab?.id)
      .then((downloadId) => sendResponse({ ok: true, downloadId }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.action === "download") {
    downloadMedia(message, sender.tab?.id)
      .then((result) =>
        sendResponse(
          typeof result === "object"
            ? { ok: true, anchor: result.anchor }
            : { ok: true, downloadId: result },
        ),
      )
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.action === "preview") {
    openPreviewTab(message.url, sender.tab?.id)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.action === "openTab") {
    if (typeof message.url !== "string" || !message.url) {
      sendResponse({ ok: false, error: "Tab URL must be a non-empty string." });
      return;
    }
    chrome.tabs
      .create({ url: message.url, active: false })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });
  if (contexts.length) return;
  if (!creatingOffscreenDocument) {
    creatingOffscreenDocument = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: ["BLOBS", "WORKERS"],
        justification: "Download and mux independent media tracks after the source tab navigates.",
      })
      .finally(() => {
        creatingOffscreenDocument = null;
      });
  }
  await creatingOffscreenDocument;
}

async function startIndependentMux(message, tabId) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    target: "ffmpeg-offscreen",
    action: "startIndependentMux",
    ...message,
    tabId,
  });
  if (!response?.ok) {
    throw new Error(response?.error || "Offscreen mux could not be started.");
  }
}

async function handleIndependentMuxResult(message) {
  const notifyTab = (result) => {
    if (!message.tabId) return;
    chrome.tabs
      .sendMessage(message.tabId, {
        action: "independentMuxResult",
        muxId: message.muxId,
        ...result,
      })
      .catch(() => {});
  };

  if (!message.ok) {
    notifyTab({
      ok: false,
      canceled: message.canceled,
      error: message.error || "Independent mux failed.",
    });
    return;
  }

  try {
    const filename = replaceExtension(message.filename, message.extension);
    await downloadPreparedUrl(
      {
        url: message.url,
        filename,
        folder: message.folder,
        saveAs: message.saveAs,
      },
      message.tabId,
      message.muxId,
    );
    notifyTab({ ok: true });
  } catch (error) {
    chrome.runtime
      .sendMessage({
        target: "ffmpeg-offscreen",
        action: "releaseIndependentMux",
        muxId: message.muxId,
        url: message.url,
      })
      .catch(() => {});
    notifyTab({ ok: false, error: error.message });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === FETCH_PORT) {
    handleFetchPort(port);
  } else if (port.name === BLOB_STORE_PORT) {
    handleBlobStorePort(port);
  }
});

// ---------------------------------------------------------------------------
// Zero-copy media fetch (Port + ArrayBuffer transfer)
// ---------------------------------------------------------------------------

function handleFetchPort(port) {
  port.onMessage.addListener((message) => {
    if (message?.action !== "fetchMedia" || typeof message.url !== "string") {
      return;
    }
    fetchMedia(message.url)
      .then(({ mimeType, data }) => {
        port.postMessage({ ok: true, mimeType, data }, [data]);
      })
      .catch((error) => {
        try {
          port.postMessage({ ok: false, error: error.message });
        } catch {}
      });
  });
}

async function fetchMedia(url) {
  if (url.startsWith("blob:") || url.startsWith("data:")) {
    throw new Error("Page-local media cannot be fetched from the background.");
  }
  // Reuse the referrer rewrite so hotlink-protected images (which answer a
  // bare worker fetch with 403) can still be copied or cropped.
  const response = await fetchWithReferer(url);
  if (!response.ok) throw new Error(`Fetch failed (${response.status}).`);
  const data = await response.arrayBuffer();
  const mimeType = response.headers.get("Content-Type") || "";
  return { mimeType, data };
}

// ---------------------------------------------------------------------------
// Blob download persistence (survives tab close via IndexedDB)
// ---------------------------------------------------------------------------

function handleBlobStorePort(port) {
  const jobIds = new Set();
  const sourceTabId = port.sender?.tab?.id;
  portJobSets.set(port, jobIds);
  port.onMessage.addListener((message) => {
    if (message?.jobId) jobIds.add(message.jobId);
    handleStoreMessage(message, sourceTabId)
      .then(() => {
        if (message?.requestId) {
          port.postMessage({ requestId: message.requestId, ok: true });
        }
      })
      .catch((error) => {
        if (message?.requestId) {
          port.postMessage({
            requestId: message.requestId,
            ok: false,
            error: error.message,
          });
        }
      });
  });
  port.onDisconnect.addListener(() => {
    portJobSets.delete(port);
    finalizeInterruptedJobs(jobIds);
  });
}

const jobQueues = new Map();

function handleStoreMessage(message, tabId) {
  if (!message?.jobId) return Promise.resolve();
  const jobId = message.jobId;
  const previous = jobQueues.get(jobId) || Promise.resolve();
  const next = previous.then(() => handleStoreMessageNow(message, tabId));
  const chained = next.catch(() => {});
  jobQueues.set(jobId, chained);
  chained.finally(() => {
    if (jobQueues.get(jobId) === chained) jobQueues.delete(jobId);
  });
  return next;
}

async function handleStoreMessageNow(message, tabId) {
  const { jobId } = message;
  if (message.action === "job-start") {
    const meta = (await getJobMeta(jobId)) || {};
    await putJobMeta({
      jobId,
      filename: message.filename || meta.filename || "",
      folder: message.folder || meta.folder || "",
      saveAs: message.saveAs === true || meta.saveAs === true,
      tabId: Number.isInteger(tabId) ? tabId : meta.tabId,
      status: "recording",
      seq: meta.seq || 0,
      finalBlob: meta.finalBlob || null,
    });
  } else if (message.action === "chunk") {
    await appendChunk(jobId, message.blob);
  } else if (message.action === "finalize") {
    const meta = await getJobMeta(jobId);
    // job-start always precedes finalize on the same port. Missing/canceled
    // metadata means cancellation won the race, so a late final blob must be
    // discarded instead of opening a save dialog.
    if (!meta || meta.status !== "recording") return;
    await putJobMeta({
      jobId,
      filename: message.filename || meta.filename || "",
      folder: message.folder || meta.folder || "",
      saveAs: message.saveAs === true || meta.saveAs === true,
      tabId: Number.isInteger(tabId) ? tabId : meta.tabId,
      status: "done",
      seq: meta.seq || 0,
      finalBlob: message.blob,
    });
    await downloadJob(jobId);
  } else if (message.action === "cancel") {
    await cancelJob(jobId);
  }
}

function finalizeInterruptedJobs(jobIds) {
  (async () => {
    const metas = jobIds ? [] : await getAllJobMetas();
    const targets = jobIds ? jobIds : new Set(metas.map((meta) => meta.jobId));
    for (const jobId of targets) {
      const meta = await getJobMeta(jobId);
      if (!meta) continue;
      if (meta.status === "canceled") {
        if (Date.now() - (meta.updatedAt || 0) > 24 * 60 * 60 * 1000) {
          await deleteJob(jobId);
        }
        continue;
      }
      if (meta.status !== "recording") continue;
      // Safety net: never keep abandoned data around forever.
      if (Date.now() - (meta.updatedAt || 0) > 24 * 60 * 60 * 1000) {
        await deleteJob(jobId);
        continue;
      }
      const chunks = await getAllChunks(jobId);
      if (!meta.finalBlob && !chunks.length) {
        await deleteJob(jobId);
        continue;
      }
      await downloadJob(jobId);
    }
  })().catch((error) => {
    console.error("[Media Downloader] Finalize interrupted jobs failed:", error);
  });
}

async function downloadJob(jobId) {
  const meta = await getJobMeta(jobId);
  if (!meta) return;
  const fromChunks = !meta.finalBlob;
  const blob = meta.finalBlob || (await buildBlobFromChunks(jobId));
  if (!blob) return;

  let filename = buildFilename(meta);
  if (fromChunks) {
    filename = replaceExtension(filename, blob.type.includes("webm") ? "webm" : "mp4");
  }

  let url;
  let isObjectUrl = false;
  try {
    const created = await createDownloadableUrl(blob);
    url = created.url;
    isObjectUrl = created.isObjectUrl;
  } catch (error) {
    // A job that cannot be turned into a download URL must never linger:
    // drop it so it stops being retried on every service worker start.
    await deleteJob(jobId);
    throw error;
  }

  let downloadId;
  try {
    downloadId = await new Promise((resolve, reject) => {
      chrome.downloads.download(
        buildBrowserDownloadOptions({
          url,
          filename,
          saveAs: !filename.includes("/") && meta.saveAs === true,
        }),
        (id) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          trackSourceFocus(id, meta.tabId);
          resolve(id);
        },
      );
    });
  } catch (error) {
    console.error("[Media Downloader] Blob download failed:", error);
    if (isObjectUrl) URL.revokeObjectURL(url);
    await deleteJob(jobId);
    return;
  }

  activeBlobUrls.set(downloadId, { jobId, url, isObjectUrl });
  // The download is now owned by the browser (the object URL keeps the blob
  // alive). Drop the IndexedDB copy immediately so a completed or interrupted
  // download can never leave a stale job behind, even across service worker
  // restarts.
  await deleteJob(jobId);
}

/**
 * Service workers have no URL.createObjectURL. Prefer object URLs when they
 * exist; otherwise encode the blob as a data: URL with FileReader so the
 * download can still start from the service worker.
 */
function blobToDataUrl(blob) {
  return readBlobAsDataUrl(blob)
    .then((url) => ({ url }))
    .catch(() => {
      throw new Error("Blob could not be encoded for download.");
    });
}

function createDownloadableUrl(blob) {
  if (typeof URL.createObjectURL === "function") {
    return Promise.resolve({ url: URL.createObjectURL(blob), isObjectUrl: true });
  }
  if (blob.size > 512 * 1024 * 1024) {
    return Promise.reject(
      new Error(
        "Blob is too large to encode inside the background worker; " +
          "keep the tab open and use the page's download fallback.",
      ),
    );
  }
  return blobToDataUrl(blob).then(({ url }) => ({ url, isObjectUrl: false }));
}

chrome.downloads.onChanged.addListener((delta) => {
  const state = delta.state?.current;
  if (state !== "complete" && state !== "interrupted") return;
  const focusTabId = downloadFocusTargets.get(delta.id);
  if (focusTabId) {
    downloadFocusTargets.delete(delta.id);
    restoreSourceTabFocus(focusTabId);
  }
  stopDownloadProgress(delta.id, state);
  const prepared = activePreparedDownloads.get(delta.id);
  if (prepared) {
    activePreparedDownloads.delete(delta.id);
    if (prepared.offscreenMuxId) {
      chrome.runtime
        .sendMessage({
          target: "ffmpeg-offscreen",
          action: "releaseIndependentMux",
          muxId: prepared.offscreenMuxId,
          url: prepared.url,
        })
        .catch(() => {});
    } else if (prepared.tabId) {
      chrome.tabs
        .sendMessage(prepared.tabId, {
          action: "releaseMuxUrl",
          url: prepared.url,
        })
        .catch(() => {});
    }
  }
  const entry = activeBlobUrls.get(delta.id);
  if (!entry) return;
  activeBlobUrls.delete(delta.id);
  if (entry.isObjectUrl !== false) {
    URL.revokeObjectURL(entry.url);
  }
  if (entry.jobId) deleteJob(entry.jobId).catch(() => {});
});

async function buildBlobFromChunks(jobId) {
  const chunks = await getAllChunks(jobId);
  if (!chunks.length) return null;
  return new Blob(
    chunks.map((chunk) => chunk.blob),
    {
      type: chunks[0].mimeType || "video/mp4",
    },
  );
}

function buildFilename(meta) {
  let filename = meta.filename || `video-${Date.now()}.mp4`;
  const folder = (meta.folder || "").trim().replace(/^[/\\]+|[/\\]+$/g, "");
  if (folder && !hasForbiddenFolder(folder)) {
    filename = `${folder}/${filename}`;
  }
  return filename;
}

// ---------------------------------------------------------------------------
// IndexedDB helpers
// ---------------------------------------------------------------------------

let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "jobId" });
      }
      if (!db.objectStoreNames.contains(CHUNK_STORE)) {
        const store = db.createObjectStore(CHUNK_STORE, {
          keyPath: ["jobId", "seq"],
        });
        store.createIndex("jobId", "jobId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function requestResult(request, mode) {
  return new Promise((resolve, reject) => {
    if (mode === "tx") {
      const transaction = request;
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      return;
    }
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getJobMeta(jobId) {
  const db = await openDb();
  const tx = db.transaction(META_STORE, "readonly");
  const request = tx.objectStore(META_STORE).get(jobId);
  return (await requestResult(request)) || null;
}

async function putJobMeta(meta) {
  const db = await openDb();
  const tx = db.transaction(META_STORE, "readwrite");
  tx.objectStore(META_STORE).put({ ...meta, updatedAt: Date.now() });
  return requestResult(tx, "tx");
}

async function getAllJobMetas() {
  const db = await openDb();
  const tx = db.transaction(META_STORE, "readonly");
  const request = tx.objectStore(META_STORE).getAll();
  return (await requestResult(request)) || [];
}

async function appendChunk(jobId, blob) {
  if (!blob) return;
  let meta = await getJobMeta(jobId);
  if (!meta) {
    meta = {
      jobId,
      filename: "",
      folder: "",
      saveAs: false,
      status: "recording",
      seq: 0,
      finalBlob: null,
      updatedAt: Date.now(),
    };
  }
  if (meta.status !== "recording") return;
  const db = await openDb();
  const tx = db.transaction([META_STORE, CHUNK_STORE], "readwrite");
  tx.objectStore(CHUNK_STORE).put({
    jobId,
    seq: meta.seq,
    blob,
    mimeType: blob.type || "",
  });
  tx.objectStore(META_STORE).put({ ...meta, seq: meta.seq + 1 });
  return requestResult(tx, "tx");
}

async function getAllChunks(jobId) {
  const db = await openDb();
  const tx = db.transaction(CHUNK_STORE, "readonly");
  const index = tx.objectStore(CHUNK_STORE).index("jobId");
  const request = index.getAll(jobId);
  const rows = (await requestResult(request)) || [];
  return rows.sort((a, b) => a.seq - b.seq);
}

async function deleteJob(jobId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, CHUNK_STORE], "readwrite");
    tx.objectStore(META_STORE).delete(jobId);
    const index = tx.objectStore(CHUNK_STORE).index("jobId");
    const cursorRequest = index.openCursor(IDBKeyRange.only(jobId));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Keep a short-lived cancellation tombstone while removing all captured data.
 * MediaRecorder may send its final chunk after the cancel message; appendChunk
 * will see this status and ignore that late chunk instead of recreating a job.
 */
async function cancelJob(jobId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([META_STORE, CHUNK_STORE], "readwrite");
    tx.objectStore(META_STORE).put({
      jobId,
      filename: "",
      folder: "",
      saveAs: false,
      status: "canceled",
      seq: 0,
      finalBlob: null,
      updatedAt: Date.now(),
    });
    const index = tx.objectStore(CHUNK_STORE).index("jobId");
    const cursorRequest = index.openCursor(IDBKeyRange.only(jobId));
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Recover jobs left behind from a previous service worker session. A live
// content-script port keeps the worker alive, so this only runs while no page
// is currently recording. Delay briefly so a freshly restarted worker does not
// race a page that is reconnecting its port.
setTimeout(() => finalizeInterruptedJobs(null), 5000);

// ---------------------------------------------------------------------------
// Regular (URL) media downloads
// ---------------------------------------------------------------------------

function startBrowserDownload(download, tabId, videoId) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(buildBrowserDownloadOptions(download), (downloadId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      trackSourceFocus(downloadId, tabId);
      if (videoId) startDownloadProgress(downloadId, videoId, tabId);
      resolve(downloadId);
    });
  });
}

/**
 * Serve a hotlink-protected URL by fetching it with a `Referer` the CDN
 * accepts. With Save As the page saves the bytes through `<a download>` so the
 * browser keeps both the real filename and its last Save As folder; naming a
 * nameless blob through `chrome.downloads` resets that folder to Downloads.
 */
async function downloadBlobMedia(url, filename, saveAs, tabId, videoId) {
  const probe = await probeHotlinkProtection(url);
  if (!probe.blocked || !probe.fetchable) return null;
  const blob = await fetchMediaWithReferrer(url);
  if (saveAs === true && tabId !== undefined) {
    const { url: dataUrl } = await blobToDataUrl(blob);
    return { anchor: { href: dataUrl, filename } };
  }
  const { url: blobUrl, isObjectUrl } = await createDownloadableUrl(blob);
  try {
    const downloadId = await startBrowserDownload(
      { url: blobUrl, filename, saveAs },
      tabId,
      videoId,
    );
    if (isObjectUrl) {
      activeBlobUrls.set(downloadId, { jobId: null, url: blobUrl, isObjectUrl });
    }
    return downloadId;
  } catch (error) {
    if (isObjectUrl) URL.revokeObjectURL(blobUrl);
    throw error;
  }
}

async function downloadMedia({ url, folder, saveAs, mediaType, videoId }, tabId) {
  if (typeof url !== "string" || !url) {
    throw new TypeError("Download URL must be a non-empty string.");
  }
  let filename = getFilenameFromUrl(url, mediaType);

  if (typeof folder === "string") {
    folder = folder.trim().replace(/^[/\\]+|[/\\]+$/g, "");
    if (folder && !hasForbiddenFolder(folder)) {
      filename = `${folder}/${filename}`;
      saveAs = false;
    }
  }

  if (canFetchWithReferrer(url)) {
    try {
      const downloadId = await downloadBlobMedia(url, filename, saveAs, tabId, videoId);
      if (downloadId !== null) return downloadId;
    } catch (error) {
      console.warn("[Media Downloader] Referrer download failed, using a direct download:", error);
    }
  }

  return startBrowserDownload({ url, filename, saveAs }, tabId, videoId);
}

/**
 * Dia can leave its web contents without an active click target after closing
 * a native download sheet. Restore the originating window only when its tab is
 * still active, so a user-initiated tab switch is never undone.
 */
async function restoreSourceTabFocus(tabId) {
  if (!Number.isInteger(tabId)) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active || !Number.isInteger(tab.windowId)) return;
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
  } catch {}
}

async function trackSourceFocus(downloadId, tabId) {
  if (!Number.isInteger(downloadId) || !Number.isInteger(tabId)) return;
  downloadFocusTargets.set(downloadId, tabId);
  try {
    const [item] = await chrome.downloads.search({ id: downloadId });
    if (!item) {
      downloadFocusTargets.delete(downloadId);
      return;
    }
    if (item?.state !== "complete" && item?.state !== "interrupted") return;
    if (downloadFocusTargets.get(downloadId) !== tabId) return;
    downloadFocusTargets.delete(downloadId);
    restoreSourceTabFocus(tabId);
  } catch {}
}

function startDownloadProgress(downloadId, videoId, tabId) {
  if (!Number.isInteger(downloadId) || !videoId) return;
  const existing = downloadProgressTimers.get(downloadId);
  if (existing) clearInterval(existing.timer);
  const publish = async () => {
    try {
      const [item] = await chrome.downloads.search({ id: downloadId });
      if (!item) return;
      const progress =
        item.totalBytes > 0 ? Math.min(100, (item.bytesReceived / item.totalBytes) * 100) : null;
      if (item.state === "complete" || item.state === "interrupted") {
        stopDownloadProgress(downloadId, item.state);
        return;
      }
      chrome.runtime
        .sendMessage({
          action: "popupMediaStatus",
          videoId,
          status: "progress",
          message: "Downloading video…",
          progress,
        })
        .catch(() => {});
      if (tabId) {
        chrome.tabs
          .sendMessage(tabId, {
            action: "directDownloadStatus",
            videoId,
            status: "progress",
            message: "Downloading video…",
            progress,
          })
          .catch(() => {});
      }
    } catch {}
  };
  downloadProgressTimers.set(downloadId, {
    videoId,
    tabId,
    timer: setInterval(publish, 500),
  });
  persistDirectDownloadProgress();
  publish();
}

function stopDownloadProgress(downloadId, state) {
  const tracked = downloadProgressTimers.get(downloadId);
  if (!tracked) return;
  clearInterval(tracked.timer);
  downloadProgressTimers.delete(downloadId);
  persistDirectDownloadProgress();
  chrome.runtime
    .sendMessage({
      action: "popupMediaStatus",
      videoId: tracked.videoId,
      status: state === "complete" ? "complete" : "error",
      message: state === "complete" ? "Video downloaded." : "Video download interrupted.",
      progress: state === "complete" ? 100 : null,
    })
    .catch(() => {});
  if (tracked.tabId) {
    chrome.tabs
      .sendMessage(tracked.tabId, {
        action: "directDownloadStatus",
        videoId: tracked.videoId,
        status: state === "complete" ? "complete" : "error",
        message: state === "complete" ? "Video downloaded." : "Video download interrupted.",
        progress: state === "complete" ? 100 : null,
      })
      .catch(() => {});
  }
}

function persistDirectDownloadProgress() {
  const entries = [...downloadProgressTimers].map(([downloadId, { videoId, tabId }]) => ({
    downloadId,
    videoId,
    tabId,
  }));
  directDownloadPersistQueue = directDownloadPersistQueue
    .catch(() => {})
    .then(() =>
      chrome.storage.session.set({
        [DIRECT_DOWNLOAD_STORAGE_KEY]: entries,
      }),
    )
    .catch(() => {});
}

async function restoreDirectDownloadProgress() {
  try {
    const stored = await chrome.storage.session.get(DIRECT_DOWNLOAD_STORAGE_KEY);
    const entries = stored[DIRECT_DOWNLOAD_STORAGE_KEY];
    if (!Array.isArray(entries)) return;
    for (const { downloadId, videoId, tabId } of entries) {
      if (!Number.isInteger(downloadId) || !videoId) continue;
      const [item] = await chrome.downloads.search({ id: downloadId });
      if (!item || item.state === "complete" || item.state === "interrupted") {
        if (tabId) {
          const complete = item?.state === "complete";
          chrome.tabs
            .sendMessage(tabId, {
              action: "directDownloadStatus",
              videoId,
              status: complete ? "complete" : "error",
              message: complete ? "Video downloaded." : "Video download was interrupted.",
              progress: complete ? 100 : null,
            })
            .catch(() => {});
        }
        continue;
      }
      startDownloadProgress(downloadId, videoId, tabId);
    }
    persistDirectDownloadProgress();
  } catch {}
}

restoreDirectDownloadProgress();

function downloadPreparedUrl({ url, filename, folder, saveAs }, tabId, offscreenMuxId) {
  return new Promise((resolve, reject) => {
    if (typeof url !== "string" || !url) {
      reject(new TypeError("Prepared download URL must be a non-empty string."));
      return;
    }
    filename = (filename || `video-${Date.now()}.mp4`).replace(/[^a-zA-Z0-9.\-_]/g, "_");
    if (typeof folder === "string") {
      folder = folder.trim().replace(/^[/\\]+|[/\\]+$/g, "");
      if (folder && !hasForbiddenFolder(folder)) {
        filename = `${folder}/${filename}`;
        saveAs = false;
      }
    }
    chrome.downloads.download(
      buildBrowserDownloadOptions({ url, filename, saveAs }),
      (downloadId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        trackSourceFocus(downloadId, tabId);
        activePreparedDownloads.set(downloadId, { url, tabId, offscreenMuxId });
        resolve(downloadId);
      },
    );
  });
}

/** Download an image that the content script re-encoded into the chosen format. */
async function saveImageBlob({ dataUrl, mimeType, filename, folder, saveAs }, tabId) {
  // Extension messages are JSON-serialized, so bytes travel as a data: URL
  // rather than an ArrayBuffer (which a worker would receive as a plain object).
  if (typeof dataUrl !== "string" || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) {
    throw new TypeError("Image data must be an image data: URL.");
  }
  if (typeof filename !== "string" || !filename) {
    throw new TypeError("Image filename must be a non-empty string.");
  }
  if (typeof mimeType !== "string" || !/^image\//i.test(mimeType)) {
    throw new TypeError("Image MIME type is required.");
  }
  const response = await fetch(dataUrl);
  if (!response.ok) throw new Error("Image data could not be decoded.");
  const blob = await response.blob();
  const { url, isObjectUrl } = await createDownloadableUrl(blob);
  try {
    const downloadId = await downloadPreparedUrl({ url, filename, folder, saveAs }, tabId);
    if (isObjectUrl) activeBlobUrls.set(downloadId, { jobId: null, url, isObjectUrl });
    return downloadId;
  } catch (error) {
    if (isObjectUrl) URL.revokeObjectURL(url);
    throw error;
  }
}

function getFilenameFromUrl(url, mediaType = "image") {
  const fallbackExtension = mediaType === "video" ? "mp4" : "jpg";
  const fallbackName = () => `${mediaType}-${Date.now()}.${fallbackExtension}`;

  if (url.startsWith("data:")) {
    const mime = url.match(/data:([^;]*);/);
    const extension = mime ? mime[1].split("/")[1] : fallbackExtension;
    return `${mediaType}-${Date.now()}.${extension}`;
  }

  try {
    const pathname = new URL(url).pathname;
    let name = pathname.slice(pathname.lastIndexOf("/") + 1);
    if (!name) return fallbackName();
    name = decodeURIComponent(name);
    name = name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
    if (!name.includes(".")) name += `.${fallbackExtension}`;
    return name;
  } catch {
    return fallbackName();
  }
}

// ---------------------------------------------------------------------------
// Preview tab
// ---------------------------------------------------------------------------

async function openPreviewTab(url, sourceTabId) {
  if (typeof url !== "string" || !url) {
    throw new TypeError("Preview URL must be a non-empty string.");
  }
  const sourceTab = sourceTabId
    ? await chrome.tabs.get(sourceTabId)
    : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!sourceTab?.id) throw new Error("Source tab was not found.");

  const previewTab = await chrome.tabs.create({
    url,
    active: false,
    windowId: sourceTab.windowId,
    index: sourceTab.index + 1,
    pinned: sourceTab.pinned,
  });
  if (!previewTab?.id) throw new Error("Preview tab was not created.");

  if (sourceTab.groupId >= 0) {
    await chrome.tabs.group({
      tabIds: previewTab.id,
      groupId: sourceTab.groupId,
    });
  }

  await keepPreviewNextToSource(previewTab.id, sourceTab.id);
}

async function keepPreviewNextToSource(previewTabId, sourceTabId) {
  let moving = false;
  let disposed = false;
  const enforcePosition = async () => {
    if (moving || disposed) return;
    moving = true;
    try {
      const [sourceTab, previewTab] = await Promise.all([
        chrome.tabs.get(sourceTabId),
        chrome.tabs.get(previewTabId),
      ]);
      const targetIndex = sourceTab.index + 1;
      if (previewTab.windowId !== sourceTab.windowId || previewTab.index !== targetIndex) {
        await chrome.tabs.move(previewTabId, {
          windowId: sourceTab.windowId,
          index: targetIndex,
        });
      }
    } finally {
      moving = false;
    }
  };
  const handleMoved = (tabId) => {
    if (tabId === previewTabId || tabId === sourceTabId) enforcePosition();
  };
  const handleUpdated = (tabId, changeInfo) => {
    if (tabId === previewTabId && changeInfo.status === "complete") {
      enforcePosition();
    }
  };

  chrome.tabs.onMoved.addListener(handleMoved);
  chrome.tabs.onAttached.addListener(handleMoved);
  chrome.tabs.onUpdated.addListener(handleUpdated);
  await enforcePosition();
  setTimeout(() => {
    disposed = true;
    chrome.tabs.onMoved.removeListener(handleMoved);
    chrome.tabs.onAttached.removeListener(handleMoved);
    chrome.tabs.onUpdated.removeListener(handleUpdated);
  }, 5000);
}
