import { DEFAULT_SETTINGS } from "./src/shared/settings.js";
import { buildDirectVideoItems } from "./src/shared/direct-media.js";
import { triggerAnchorDownload } from "./src/shared/anchor-download.js";

const listEl = document.getElementById("media-list");
const emptyEl = document.getElementById("empty");
const noticeEl = document.getElementById("notice");
const countEl = document.getElementById("count");
const scanBtn = document.getElementById("scan");
const scanEmptyBtn = document.getElementById("scan-empty");
const downloadAllBtn = document.getElementById("download-all");
const clearBtn = document.getElementById("clear");

let activeTabId;
let activeTabTitle = "";
let activeFrameIds = [0];
let settings = { ...DEFAULT_SETTINGS };
let mediaItems = [];
let directMediaItems = [];
const itemStates = new Map();
const itemProgress = new Map();
const reportedVideoIds = new Set();
const trackedDirectDownloads = new Map();
let refreshInFlight = false;
let refreshTimer;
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
    throw new Error("Open a regular web page and reload it once.");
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
  if (!results.length) {
    throw new Error("Open a regular web page and reload it once.");
  }
  return results.flatMap(({ frameId, response }) =>
    (response.media || []).map((item) => ({ ...item, frameId })),
  );
}

function computeMediaHash(items) {
  return items.map(i => `${i.id}:${i.duration}:${i.width}:${i.height}:${i.sourceLabel}:${i.poster}`).join("|");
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
    
    // Only re-render if the media list actually changed
    const newHash = computeMediaHash(newItems);
    if (newHash !== lastMediaHash) {
      mediaItems = newItems;
      lastMediaHash = newHash;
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
    if (item.downloadStatus) applyStatus(item.id, item.downloadStatus, false);
  });
}

function render() {
  listEl.replaceChildren();
  countEl.textContent = `${mediaItems.length} found`;
  emptyEl.hidden = mediaItems.length > 0;
  listEl.hidden = mediaItems.length === 0;
  downloadAllBtn.disabled = mediaItems.length === 0;
  clearBtn.disabled = mediaItems.length === 0;

  mediaItems.forEach((item) => listEl.appendChild(createMediaCard(item)));
  
  lastMediaHash = computeMediaHash(mediaItems);
}

function createMediaCard(item) {
  const state = itemStates.get(item.id) || (item.active ? "downloading" : "ready");
  const progress = itemProgress.get(item.id);
  const isInstagram = item.sourceLabel?.toLowerCase().includes("instagram") || item.isInstagram;
  const isBlob = item.sourceLabel === "Blob stream";

  const article = document.createElement("article");
  article.className = `media-card state-${state}`;
  article.dataset.videoId = item.id;
  if (isInstagram) article.classList.add("instagram-video");

  // Body
  const body = document.createElement("div");
  body.className = "media-body";

  const head = document.createElement("div");
  head.className = "media-head";

  const title = document.createElement("h2");
  title.textContent = item.title || `Video ${item.id.slice(0, 8)}`;

  // Source badge
  const sourceBadge = document.createElement("span");
  sourceBadge.className = `source-badge${isInstagram ? " instagram" : isBlob ? " blob" : ""}`;
  sourceBadge.textContent = isInstagram ? "Instagram" : isBlob ? "Blob" : "Video";
  head.append(title, sourceBadge);

  const page = document.createElement("p");
  page.className = "page-title";
  page.textContent = item.pageTitle || document.title || "Unknown page";

  const facts = document.createElement("p");
  facts.className = "facts";

  const factParts = [];

  if (item.direct) {
    factParts.push(`<span class="fact-badge quality">Video file</span>`);
  } else {
    // Duration
    if (item.duration && item.duration > 0) {
      factParts.push(`<span class="fact-badge">${formatDuration(item.duration)}</span>`);
    } else {
      factParts.push(`<span class="fact-badge">Live</span>`);
    }

    // Resolution
    if (item.width && item.height) {
      factParts.push(`<span class="fact-badge quality">${item.width}×${item.height}</span>`);
    } else if (item.isAdaptive) {
      factParts.push(`<span class="fact-badge quality">Adaptive</span>`);
    }
  }

  // Source label
  if (item.sourceLabel) {
    factParts.push(
      `<span class="fact-badge${isInstagram ? " instagram" : ""}">${item.sourceLabel}</span>`,
    );
  }

  facts.innerHTML = factParts.join("");
  body.append(head, page, facts);

  // Progress bar
  if (progress !== undefined && ["downloading", "started", "complete"].includes(state)) {
    const progressTrack = document.createElement("div");
    progressTrack.className = "progress-track";
    progressTrack.setAttribute("role", "progressbar");
    progressTrack.setAttribute("aria-label", "Download progress");
    progressTrack.dataset.videoId = item.id;
    if (Number.isFinite(progress)) {
      const percent = Math.max(0, Math.min(100, Math.round(progress)));
      progressTrack.setAttribute("aria-valuenow", String(percent));
      progressTrack.innerHTML = `<span style="width: ${percent}%"></span>`;
    } else {
      progressTrack.classList.add("indeterminate");
      progressTrack.innerHTML = "<span></span>";
    }
    body.appendChild(progressTrack);
  }

  // Actions
  const actions = document.createElement("div");
  actions.className = "card-actions";
  const download = document.createElement("button");
  download.type = "button";
  download.className = "download-button";
  download.dataset.videoId = item.id;
  
  const progressValue = Number.isFinite(progress) ? Math.round(progress) : null;
  if (state === "downloading" && progressValue !== null) {
    download.textContent = `${progressValue}%`;
  } else {
    const labels = {
      downloading: "Downloading",
      complete: "Saved",
      started: "Started",
      error: "Retry",
    };
    download.textContent = labels[state] || "Download";
  }
  download.disabled = ["downloading", "started", "complete"].includes(state);
  if (state === "complete") download.classList.add("complete");
  download.addEventListener("click", () => downloadItem(item.id));

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove-button";
  remove.title = "Remove from list";
  remove.setAttribute("aria-label", "Remove from list");
  remove.textContent = "×";
  remove.addEventListener("click", () => removeItem(item.id));

  actions.append(download, remove);
  article.append(body, actions);
  return article;
}

function updateProgressBar(videoId, progress) {
  const track = listEl.querySelector(`.progress-track[data-video-id="${videoId}"]`);
  if (!track) return;
  
  if (Number.isFinite(progress)) {
    const percent = Math.max(0, Math.min(100, Math.round(progress)));
    track.classList.remove("indeterminate");
    track.setAttribute("aria-valuenow", String(percent));
    track.innerHTML = `<span style="width: ${percent}%"></span>`;
  } else {
    track.classList.add("indeterminate");
    track.innerHTML = "<span></span>";
  }
}

function updateDownloadButton(videoId, state, progress) {
  const btn = listEl.querySelector(`.download-button[data-video-id="${videoId}"]`);
  if (!btn) return;
  
  if (state === "downloading" && Number.isFinite(progress)) {
    btn.textContent = `${Math.round(progress)}%`;
  } else {
    const labels = {
      downloading: "Downloading",
      complete: "Saved",
      started: "Started",
      error: "Retry",
    };
    btn.textContent = labels[state] || "Download";
  }
  btn.disabled = ["downloading", "started", "complete"].includes(state);
  btn.classList.toggle("complete", state === "complete");
}

function updateCardState(videoId, state) {
  const card = listEl.querySelector(`.media-card[data-video-id="${videoId}"]`);
  if (!card) return;
  
  card.className = `media-card state-${state}`;
}

async function downloadItem(videoId) {
  const item = mediaItems.find((candidate) => candidate.id === videoId);
  reportedVideoIds.delete(videoId);
  itemProgress.set(videoId, 0);
  itemStates.set(videoId, "downloading");
  
  // Targeted update instead of full render
  updateCardState(videoId, "downloading");
  updateProgressBar(videoId, 0);
  updateDownloadButton(videoId, "downloading", 0);
  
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
        trackedDirectDownloads.set(response.downloadId, videoId);
      }
      itemStates.set(videoId, "started");
      updateCardState(videoId, "started");
      updateDownloadButton(videoId, "started", null);
      showNotice("Download started.", "success");
      return;
    }
    const response = await sendToTab({ action: "downloadPopupMedia", videoId }, item?.frameId ?? 0);
    if (!response?.ok) throw new Error(response?.error || "Download failed.");
    if (!reportedVideoIds.has(videoId)) {
      itemStates.set(videoId, "started");
      updateCardState(videoId, "started");
      updateDownloadButton(videoId, "started", null);
    }
    showNotice("Download started.", "success");
  } catch (error) {
    itemStates.set(videoId, "error");
    updateCardState(videoId, "error");
    updateDownloadButton(videoId, "error", null);
    showNotice(error.message, "error");
  }
}

async function removeItem(videoId) {
  const item = mediaItems.find((candidate) => candidate.id === videoId);
  if (item?.direct) {
    itemStates.delete(videoId);
    itemProgress.delete(videoId);
    directMediaItems = directMediaItems.filter((candidate) => candidate.id !== videoId);
    mediaItems = mediaItems.filter((candidate) => candidate.id !== videoId);
    render();
    return;
  }
  try {
    const response = await sendToTab({ action: "removePopupMedia", videoId }, item?.frameId ?? 0);
    if (!response?.ok) throw new Error(response?.error || "Remove failed.");
    itemStates.delete(videoId);
    itemProgress.delete(videoId);
    mediaItems = mediaItems.filter((candidate) => candidate.id !== videoId);
    render();
  } catch (error) {
    showNotice(error.message, "error");
  }
}

async function downloadAll() {
  const pending = mediaItems.filter(
    (item) => !["downloading", "started", "complete"].includes(itemStates.get(item.id)),
  );
  await Promise.all(pending.map((item) => downloadItem(item.id)));
}

async function clearAll() {
  try {
    const responses = await sendToAllFrames({ action: "clearPopupMedia" });
    if (!responses.length && !directMediaItems.length) throw new Error("Clear failed.");
    directMediaItems = [];
    mediaItems = [];
    itemStates.clear();
    itemProgress.clear();
    render();
  } catch (error) {
    showNotice(error.message, "error");
  }
}

function setBusy(busy) {
  scanBtn.disabled = busy;
  scanEmptyBtn.disabled = busy;
  if (busy && !mediaItems.length) {
    countEl.textContent = "Scanning…";
  }
}

function showUnavailable(message) {
  mediaItems = [];
  directMediaItems = [];
  render();
  showNotice(message, "error");
}

function showNotice(message, type) {
  noticeEl.hidden = false;
  noticeEl.className = `notice notice-${type}`;
  noticeEl.textContent = message;
}

function hideNotice() {
  noticeEl.hidden = true;
  noticeEl.textContent = "";
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

scanBtn.addEventListener("click", () => loadMedia("rescanPopupMedia"));
scanEmptyBtn.addEventListener("click", () => loadMedia("rescanPopupMedia"));
downloadAllBtn.addEventListener("click", downloadAll);
clearBtn.addEventListener("click", clearAll);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action !== "popupMediaStatus" || !message.videoId) return;
  applyStatus(message.videoId, message);
});

chrome.downloads.onChanged.addListener((delta) => {
  const itemId = trackedDirectDownloads.get(delta.id);
  if (!itemId) return;
  const state = delta.state?.current;
  if (state === "complete") {
    trackedDirectDownloads.delete(delta.id);
    applyStatus(itemId, { status: "complete", progress: 100 });
  } else if (state === "interrupted") {
    trackedDirectDownloads.delete(delta.id);
    applyStatus(itemId, { status: "error" });
  }
});

function applyStatus(videoId, update, shouldRender = true) {
  reportedVideoIds.add(videoId);
  if (Number.isFinite(update.progress)) {
    const previous = itemProgress.get(videoId);
    const next = Math.max(0, Math.min(100, update.progress));
    itemProgress.set(
      videoId,
      Number.isFinite(previous) && (update.status === "progress" || update.status === "recording")
        ? Math.max(previous, next)
        : next,
    );
    // Targeted progress update
    updateProgressBar(videoId, itemProgress.get(videoId));
  } else if (update.status === "progress" || update.status === "recording") {
    if (!Number.isFinite(itemProgress.get(videoId))) {
      itemProgress.set(videoId, null);
      updateProgressBar(videoId, null);
    }
  }
  if (update.status === "complete") {
    itemStates.set(videoId, "complete");
    itemProgress.set(videoId, 100);
    updateCardState(videoId, "complete");
    updateDownloadButton(videoId, "complete", 100);
    updateProgressBar(videoId, 100);
  } else if (update.status === "error" || update.status === "canceled") {
    itemStates.set(videoId, "error");
    updateCardState(videoId, "error");
    updateDownloadButton(videoId, "error", null);
  } else if (update.status === "recording" || update.status === "progress") {
    itemStates.set(videoId, "downloading");
    updateCardState(videoId, "downloading");
    updateDownloadButton(videoId, "downloading", itemProgress.get(videoId));
  }
}

window.addEventListener("unload", () => clearInterval(refreshTimer));