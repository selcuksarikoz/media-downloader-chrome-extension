import { DEFAULT_SETTINGS } from "./src/shared/settings.js";
import { buildDirectVideoItems } from "./src/shared/direct-media.js";
import { triggerAnchorDownload } from "./src/shared/anchor-download.js";
import { ACTIVE_STATES, applyRowState, createRow, updateRowDetails } from "./src/popup/rows.js";

const listEl = document.getElementById("media-list");
const emptyEl = document.getElementById("empty");
const footerEl = document.getElementById("footer");
const noticeEl = document.getElementById("notice");
const countEl = document.getElementById("count");
const scanBtn = document.getElementById("scan");
const scanEmptyBtn = document.getElementById("scan-empty");
const optionsBtn = document.getElementById("open-options");
const downloadAllBtn = document.getElementById("download-all");
const clearBtn = document.getElementById("clear");

const UNAVAILABLE_MESSAGE = "Open a regular web page and reload it once.";
const SETTLED_STATES = new Set(["started", "downloading", "complete"]);

let activeTabId;
let activeTabTitle = "";
let activeFrameIds = [0];
let settings = { ...DEFAULT_SETTINGS };
let mediaItems = [];
let directMediaItems = [];
let rowEls = new Map();
const itemStates = new Map();
const itemProgress = new Map();
const itemMessages = new Map();
const reportedVideoIds = new Set();
// chrome.downloads id -> popup item id, plus the reverse for cancellation.
const trackedDirectDownloads = new Map();
const directDownloadByItem = new Map();
let refreshInFlight = false;
let refreshTimer;
let directPollTimer;
let noticeTimer;
let lastMediaHash = "";

init();

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id;
  activeTabTitle = tab?.title || "";
  if (!activeTabId) {
    showUnavailable("No active tab was found.");
    return;
  }
  try {
    settings = { ...DEFAULT_SETTINGS, ...(await chrome.storage.sync.get(DEFAULT_SETTINGS)) };
  } catch {}
  activeFrameIds = await discoverFrameIds();
  await loadMedia("getPopupMedia");
  refreshTimer = setInterval(refreshMedia, 2000);
}

async function collectDirectMediaFrames() {
  if (!activeTabId || typeof chrome.webNavigation?.getAllFrames !== "function") return [];
  try {
    const frames = await chrome.webNavigation.getAllFrames({ tabId: activeTabId });
    return buildDirectVideoItems(frames || [], activeTabTitle);
  } catch {
    return [];
  }
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

async function discoverFrameIds() {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTabId, allFrames: true },
      func: () => true,
    });
    const frameIds = [...new Set(results.map((result) => result.frameId))];
    return frameIds.length ? frameIds : [0];
  } catch {
    return [0];
  }
}

async function sendToTab(message, frameId = 0) {
  if (!activeTabId) throw new Error("No active tab was found.");
  try {
    return await chrome.tabs.sendMessage(activeTabId, message, { frameId });
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }
}

async function sendToAllFrames(message) {
  const results = await Promise.allSettled(
    activeFrameIds.map(async (frameId) => ({
      frameId,
      response: await sendToTab(message, frameId),
    })),
  );
  return results
    .filter((result) => result.status === "fulfilled" && result.value.response?.ok)
    .map((result) => result.value);
}

async function collectFrameMedia(action) {
  if (action === "rescanPopupMedia") {
    activeFrameIds = await discoverFrameIds();
  }
  const results = await sendToAllFrames({ action });
  if (!results.length) throw new Error(UNAVAILABLE_MESSAGE);
  return results.flatMap(({ frameId, response }) =>
    (response.media || []).map((item) => ({ ...item, frameId })),
  );
}

function computeMediaHash(items) {
  return items
    .map(
      (i) => `${i.id}:${i.duration}:${i.width}:${i.height}:${i.sourceLabel}:${i.poster}:${i.title}`,
    )
    .join("|");
}

async function loadMedia(action) {
  setBusy(true);
  hideNotice();
  try {
    let frameItems = [];
    let frameError = null;
    try {
      frameItems = await collectFrameMedia(action);
    } catch (error) {
      frameError = error;
    }
    directMediaItems = frameItems.length ? [] : await collectDirectMediaFrames();
    mediaItems = frameItems.length ? frameItems : directMediaItems;
    syncStatuses(mediaItems);
    render();
    if (!mediaItems.length && frameError) showUnavailable(frameError.message);
  } catch (error) {
    showUnavailable(error.message);
  } finally {
    setBusy(false);
  }
}

async function refreshMedia() {
  if (refreshInFlight || !activeTabId) return;
  refreshInFlight = true;
  try {
    const frameItems = await collectFrameMedia("getPopupMedia");
    const newItems = frameItems.length ? frameItems : directMediaItems;
    syncStatuses(newItems);
    // Rows update in place on status changes; only reconcile when the list changed.
    if (computeMediaHash(newItems) !== lastMediaHash) {
      mediaItems = newItems;
      render();
    }
  } catch {
    clearInterval(refreshTimer);
  } finally {
    refreshInFlight = false;
  }
}

function syncStatuses(items) {
  items.forEach((item) => {
    if (item.downloadStatus) applyStatus(item.id, item.downloadStatus);
  });
}

function getRowView(videoId, item) {
  const state = itemStates.get(videoId) || (item?.active ? "downloading" : "ready");
  return {
    state,
    progress: itemProgress.get(videoId),
    message: itemMessages.get(videoId) || "",
    cancellable: ACTIVE_STATES.has(state) && (directDownloadByItem.has(videoId) || !item?.direct),
  };
}

/** Reconcile rows by id so unchanged rows (and their thumbnails) are kept. */
function render() {
  const count = mediaItems.length;
  countEl.textContent = count ? `${count} ${count === 1 ? "video" : "videos"}` : "";
  emptyEl.hidden = count > 0;
  listEl.hidden = count === 0;
  footerEl.hidden = count === 0;

  const nextRows = new Map();
  mediaItems.forEach((item, index) => {
    const row = rowEls.get(item.id) || createRow(item);
    updateRowDetails(row, item);
    applyRowState(row, getRowView(item.id, item));
    nextRows.set(item.id, row);
    // Only move nodes that are out of place so keyboard focus survives refreshes.
    if (listEl.children[index] !== row) listEl.insertBefore(row, listEl.children[index] || null);
  });
  rowEls.forEach((row, id) => {
    if (!nextRows.has(id)) row.remove();
  });
  rowEls = nextRows;
  updateBulkActions();
  lastMediaHash = computeMediaHash(mediaItems);
}

function refreshRow(videoId) {
  const row = rowEls.get(videoId);
  if (!row) return;
  const item = mediaItems.find((candidate) => candidate.id === videoId);
  applyRowState(row, getRowView(videoId, item));
  updateBulkActions();
}

function updateBulkActions() {
  downloadAllBtn.disabled = !getPendingItems().length;
  clearBtn.disabled = mediaItems.length === 0;
}

function getPendingItems() {
  return mediaItems.filter((item) => !SETTLED_STATES.has(getRowView(item.id, item).state));
}

function setItemState(videoId, state, { progress, message = "" } = {}) {
  itemStates.set(videoId, state);
  if (progress !== undefined) itemProgress.set(videoId, progress);
  itemMessages.set(videoId, message);
  refreshRow(videoId);
}

async function downloadItem(videoId) {
  const item = mediaItems.find((candidate) => candidate.id === videoId);
  reportedVideoIds.delete(videoId);
  setItemState(videoId, "started", { progress: null });

  try {
    if (item?.direct) {
      const response = await sendRuntimeMessage({
        action: "download",
        url: item.directUrl,
        mediaType: item.mediaType,
        folder: settings.downloadFolder,
        saveAs: settings.showSaveAs,
      });
      if (!response?.ok) throw new Error(response?.error || "Download failed.");
      if (response.anchor) {
        triggerAnchorDownload(response.anchor.href, response.anchor.filename);
      }
      if (Number.isInteger(response.downloadId)) {
        trackDirectDownload(response.downloadId, videoId);
        setItemState(videoId, "started", { progress: null });
      } else {
        // Handed to the browser without a trackable download id.
        setItemState(videoId, "complete", { progress: 100 });
      }
      return;
    }
    const response = await sendToTab({ action: "downloadPopupMedia", videoId }, item?.frameId ?? 0);
    if (!response?.ok) throw new Error(response?.error || "Download failed.");
    if (!reportedVideoIds.has(videoId)) setItemState(videoId, "started", { progress: null });
  } catch (error) {
    setItemState(videoId, "error", { message: error?.message || "Download failed." });
  }
}

function trackDirectDownload(downloadId, videoId) {
  trackedDirectDownloads.set(downloadId, videoId);
  directDownloadByItem.set(videoId, downloadId);
  if (!directPollTimer) directPollTimer = setInterval(pollDirectDownloads, 500);
}

function untrackDirectDownload(downloadId) {
  const videoId = trackedDirectDownloads.get(downloadId);
  trackedDirectDownloads.delete(downloadId);
  if (videoId !== undefined) directDownloadByItem.delete(videoId);
  if (!trackedDirectDownloads.size) {
    clearInterval(directPollTimer);
    directPollTimer = undefined;
  }
  return videoId;
}

/** chrome.downloads.onChanged has no byte counts, so poll them for progress. */
async function pollDirectDownloads() {
  for (const [downloadId, videoId] of trackedDirectDownloads) {
    try {
      const [download] = await chrome.downloads.search({ id: downloadId });
      if (!download || download.state !== "in_progress" || !(download.totalBytes > 0)) continue;
      applyStatus(videoId, {
        status: "progress",
        progress: (download.bytesReceived / download.totalBytes) * 100,
      });
    } catch {}
  }
}

async function cancelItem(videoId) {
  const downloadId = directDownloadByItem.get(videoId);
  if (!Number.isInteger(downloadId)) {
    const item = mediaItems.find((candidate) => candidate.id === videoId);
    if (!item || item.direct) return;
    try {
      // The content script reports the resulting "canceled" status.
      const response = await sendToTab({ action: "cancelPopupMedia", videoId }, item.frameId ?? 0);
      if (!response?.ok) throw new Error(response?.error || "Cancel failed.");
    } catch (error) {
      showNotice(error?.message || String(error), "error");
    }
    return;
  }
  // Untrack first so the resulting "interrupted" change is not reported as an error.
  untrackDirectDownload(downloadId);
  chrome.downloads.cancel(downloadId, () => {
    if (chrome.runtime.lastError) {
      showNotice(chrome.runtime.lastError.message, "error");
    }
    applyStatus(videoId, { status: "canceled" });
  });
}

async function removeItem(videoId) {
  const item = mediaItems.find((candidate) => candidate.id === videoId);
  const nextFocus = getFocusTargetAfterRemoval(videoId);
  try {
    if (item?.direct) {
      directMediaItems = directMediaItems.filter((candidate) => candidate.id !== videoId);
    } else {
      const response = await sendToTab({ action: "removePopupMedia", videoId }, item?.frameId ?? 0);
      if (!response?.ok) throw new Error(response?.error || "Remove failed.");
    }
    forgetItem(videoId);
    mediaItems = mediaItems.filter((candidate) => candidate.id !== videoId);
    render();
    if (nextFocus?.isConnected) nextFocus.focus();
    else (emptyEl.hidden ? scanBtn : scanEmptyBtn).focus();
  } catch (error) {
    showNotice(error.message, "error");
  }
}

function getFocusTargetAfterRemoval(videoId) {
  const row = rowEls.get(videoId);
  const sibling = row?.nextElementSibling || row?.previousElementSibling;
  return sibling?.querySelector("button[data-action]");
}

function forgetItem(videoId) {
  itemStates.delete(videoId);
  itemProgress.delete(videoId);
  itemMessages.delete(videoId);
}

async function downloadAll() {
  await Promise.all(getPendingItems().map((item) => downloadItem(item.id)));
}

async function clearAll() {
  try {
    const responses = await sendToAllFrames({ action: "clearPopupMedia" });
    if (!responses.length && !directMediaItems.length) throw new Error("Clear failed.");
    directMediaItems = [];
    mediaItems = [];
    itemStates.clear();
    itemProgress.clear();
    itemMessages.clear();
    render();
  } catch (error) {
    showNotice(error.message, "error");
  }
}

function openOptions() {
  chrome.runtime.openOptionsPage(() => {
    if (chrome.runtime.lastError) {
      showNotice(chrome.runtime.lastError.message || "Could not open settings.", "error");
      return;
    }
    window.close();
  });
}

function setBusy(busy) {
  scanBtn.disabled = busy;
  scanEmptyBtn.disabled = busy;
  scanBtn.classList.toggle("is-busy", busy);
  if (busy && !mediaItems.length) countEl.textContent = "Scanning…";
}

function showUnavailable(message) {
  mediaItems = [];
  directMediaItems = [];
  render();
  showNotice(message, "error");
}

function showNotice(message, type) {
  clearTimeout(noticeTimer);
  noticeEl.hidden = false;
  noticeEl.className = `notice notice-${type}`;
  noticeEl.textContent = message;
  if (type !== "error") noticeTimer = setTimeout(hideNotice, 3000);
}

function hideNotice() {
  clearTimeout(noticeTimer);
  noticeEl.hidden = true;
  noticeEl.textContent = "";
}

scanBtn.addEventListener("click", () => loadMedia("rescanPopupMedia"));
scanEmptyBtn.addEventListener("click", () => loadMedia("rescanPopupMedia"));
optionsBtn.addEventListener("click", openOptions);
downloadAllBtn.addEventListener("click", downloadAll);
clearBtn.addEventListener("click", clearAll);

listEl.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  const videoId = button?.closest(".row")?.dataset.videoId;
  if (!videoId || button.disabled) return;
  if (button.dataset.action === "download") downloadItem(videoId);
  else if (button.dataset.action === "cancel") cancelItem(videoId);
  else if (button.dataset.action === "remove") removeItem(videoId);
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action !== "popupMediaStatus" || !message.videoId) return;
  applyStatus(message.videoId, message);
});

chrome.downloads.onChanged.addListener((delta) => {
  if (!trackedDirectDownloads.has(delta.id)) return;
  const state = delta.state?.current;
  if (state === "complete") {
    applyStatus(untrackDirectDownload(delta.id), { status: "complete", progress: 100 });
  } else if (state === "interrupted") {
    const canceled = delta.error?.current === "USER_CANCELED";
    applyStatus(untrackDirectDownload(delta.id), { status: canceled ? "canceled" : "error" });
  }
});

function applyStatus(videoId, update) {
  reportedVideoIds.add(videoId);
  const status = update.status;
  const isActive = status === "progress" || status === "recording";
  if (Number.isFinite(update.progress)) {
    const previous = itemProgress.get(videoId);
    const next = Math.max(0, Math.min(100, update.progress));
    itemProgress.set(
      videoId,
      Number.isFinite(previous) && isActive ? Math.max(previous, next) : next,
    );
  } else if (isActive && !Number.isFinite(itemProgress.get(videoId))) {
    itemProgress.set(videoId, null);
  }
  if (status === "complete") {
    setItemState(videoId, "complete", { progress: 100 });
  } else if (status === "error") {
    setItemState(videoId, "error", { message: update.message || "Download failed." });
  } else if (status === "canceled") {
    setItemState(videoId, "canceled");
  } else if (isActive) {
    setItemState(videoId, "downloading", { message: update.message || "" });
  } else {
    refreshRow(videoId);
  }
}

window.addEventListener("pagehide", () => {
  clearInterval(refreshTimer);
  clearInterval(directPollTimer);
});
