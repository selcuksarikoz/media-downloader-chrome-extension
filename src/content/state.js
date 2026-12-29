import { DEFAULT_SETTINGS } from "./constants.js";

export let settings = { ...DEFAULT_SETTINGS };
export let extensionActive = false;
export let mediaMutationObserver = null;

export const mediaControls = new Map();
export const trackedMedia = new Map();
export const capturedVideos = new Map();
export const dismissedPopupVideoIds = new Set();
export const popupVideoStatuses = new Map();
export const blobDownloadRequests = new Map();
export const activeBlobJobIds = new Set();
export const activeDirectDownloadIds = new Set();
export const pendingVideoActionIds = new Set();
export const pipState = new WeakMap();
export let documentPipSession = null;
export let documentPipRequest = null;
export let autoPipVideo = null;
export let autoPipOwned = false;
export let autoPipRequest = null;
export let autoPipConfiguredVideo = null;
export let autoPipInitialized = false;
export let autoPipRefreshFrame = null;
export let autoPipMarkedVideo = null;
export let autoPipMarkedVideoWasNative = false;
export let autoPipMarkedVideoWasDisabled = false;
export let autoPipMutationObserver = null;
export let autoPipResizeObserver = null;
export const mediaHoverListeners = new WeakMap();
export const instagramNativeControlState = new WeakMap();
export const instagramImageCandidatesByAsset = new Map();
export const instagramPostImageRequests = new Map();
// Popup thumbnail per video element: { src, url } so a source change re-derives it.
export const popupVideoThumbnails = new WeakMap();
export const videoTrimRecordings = new Map();
export const blobJobIntent = new Map();
export const finalizingBlobJobIds = new Set();
export const canceledBlobJobs = new Set();
export const activeMuxWorkers = new Map();
export const muxOutputWorkers = new Map();
export const activeIndependentMuxes = new Map();
export let ffmpegHostFrame = null;
export let ffmpegHostPromise = null;

export let mseCaptureSeq = 0;
export const mseCapturePending = new Map();

export let blobStorePort = null;
export let blobStoreSeq = 0;
export const blobStorePending = new Map();

export let toastEl = null;
export let toastTimer = null;

export let lightboxOpen = false;
export const pendingFrameCaptures = new WeakSet();
export const frameStripSessions = new WeakMap();
export let frameStripPanel = null;
export const visibleMedia = new WeakSet();

export let repositionFrame = null;
export let pointerFrame = null;
export let lastPointerPosition = null;

export let visibilityStyleCacheFrame = -1;
export const visibilityStyleCache = new Map();
export const videoResolutionCache = new Map();

export let cachedModalsFrame = -1;
export let cachedModals = [];

export let contextMenuEl = null;
export let contextMenuMedia = null;

export let blobDownloadStack = null;
export const blobDownloadPanels = new Map();
export const blobDownloadStepLists = new WeakMap();
export const directDownloadPanels = new WeakSet();

export function setSettings(newSettings) {
  settings = newSettings;
}
export function setExtensionActive(value) {
  extensionActive = value;
}
export function setMediaMutationObserver(observer) {
  mediaMutationObserver = observer;
}
export function setFfmpegHostFrame(frame) {
  ffmpegHostFrame = frame;
}
export function setFfmpegHostPromise(promise) {
  ffmpegHostPromise = promise;
}
export function setMseCaptureSeq(value) {
  mseCaptureSeq = value;
}
export function allocateMseCaptureSeq() {
  return ++mseCaptureSeq;
}
export function setBlobStorePort(port) {
  blobStorePort = port;
}
export function setBlobStoreSeq(value) {
  blobStoreSeq = value;
}
export function allocateBlobStoreSeq() {
  return ++blobStoreSeq;
}
export function setToastEl(el) {
  toastEl = el;
}
export function setToastTimer(timer) {
  toastTimer = timer;
}
export function setLightboxOpen(value) {
  lightboxOpen = value;
}
export function setFrameStripPanel(panel) {
  frameStripPanel = panel;
}
export function setRepositionFrame(frame) {
  repositionFrame = frame;
}
export function setPointerFrame(frame) {
  pointerFrame = frame;
}
export function setLastPointerPosition(pos) {
  lastPointerPosition = pos;
}
export function setVisibilityStyleCacheFrame(frame) {
  visibilityStyleCacheFrame = frame;
}
export function setCachedModalsFrame(frame) {
  cachedModalsFrame = frame;
}
export function setCachedModals(modals) {
  cachedModals = modals;
}
export function setContextMenuEl(el) {
  contextMenuEl = el;
}
export function setContextMenuMedia(media) {
  contextMenuMedia = media;
}
export function setBlobDownloadStack(stack) {
  blobDownloadStack = stack;
}
export function setAutoPipVideo(video) {
  autoPipVideo = video;
}
export function setAutoPipOwned(value) {
  autoPipOwned = value;
}
export function setAutoPipRequest(promise) {
  autoPipRequest = promise;
}
export function setDocumentPipSession(session) {
  documentPipSession = session;
}
export function setDocumentPipRequest(request) {
  documentPipRequest = request;
}
export function setAutoPipConfiguredVideo(video) {
  autoPipConfiguredVideo = video;
}
export function setAutoPipInitialized(value) {
  autoPipInitialized = value;
}
export function setAutoPipRefreshFrame(frame) {
  autoPipRefreshFrame = frame;
}
export function setAutoPipMarkedVideo(video, wasNative = false, wasDisabled = false) {
  autoPipMarkedVideo = video;
  autoPipMarkedVideoWasNative = wasNative;
  autoPipMarkedVideoWasDisabled = wasDisabled;
}
export function setAutoPipMutationObserver(observer) {
  autoPipMutationObserver = observer;
}
export function setAutoPipResizeObserver(observer) {
  autoPipResizeObserver = observer;
}
export function storeInstagramImageCandidate(assetKey, candidate, maxCandidates) {
  let entries = instagramImageCandidatesByAsset.get(assetKey);
  if (!entries) {
    entries = new Map();
    instagramImageCandidatesByAsset.set(assetKey, entries);
  }
  const existing = entries.get(candidate.url);
  if (existing && existing.width > candidate.width) return;
  entries.set(candidate.url, candidate);
  while (entries.size > maxCandidates) {
    entries.delete(entries.keys().next().value);
  }
}
export function trimInstagramImageCandidates(maxAssets) {
  while (instagramImageCandidatesByAsset.size > maxAssets) {
    instagramImageCandidatesByAsset.delete(instagramImageCandidatesByAsset.keys().next().value);
  }
}
