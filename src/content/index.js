import {
  settings,
  extensionActive,
  setExtensionActive,
  mediaMutationObserver,
  documentPipSession,
  setMediaMutationObserver,
  setSettings,
} from "./state.js";
import { DEFAULT_SETTINGS } from "./constants.js";
import {
  rebuildAllMedia,
  startObserver,
  updateVideoControls,
  processAllMedia,
  cleanupMedia,
} from "./media-tracking.js";
import { updateAllButtonPositions, updatePreviewButtonVisibility } from "./action-ui.js";
import { closeContextMenu } from "./context-menu.js";
import { applySizeBadgeSetting } from "./media-size-badge.js";
import "./action-visibility.js";
import { initInstagramImageCandidates } from "./instagram-image-candidates.js";
import { initInstagramPostImageUpgrade } from "./instagram-post-image.js";
import { applyAutoPictureInPictureSetting, initAutoPictureInPicture } from "./auto-pip.js";
import { applyPopupBlockerSetting } from "./popup-blocker.js";
import { closeFrameStrip } from "./frame-strip.js";
import { initFrameShortcutMessages } from "./frame-shortcut.js";
import "./blob-store.js";
import "./blob-mux.js";
import "./blob-status.js";
import "./nav-guards.js";
import "./messaging.js";
import "./context-menu.js";
import "./media-tracking.js";

initInstagramImageCandidates();
initInstagramPostImageUpgrade();

function init() {
  initFrameShortcutMessages();
  chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
    setSettings(items);
    if (settings.downloadFolder) {
      setSettings({ ...settings, downloadFolder: "" });
      chrome.storage.sync.set({ downloadFolder: "" });
    }
    applyDomainAccess();
    applyPopupBlockerSetting();
    initAutoPictureInPicture();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    Object.entries(changes).forEach(([key, change]) => {
      settings[key] = change.newValue;
    });
    if (changes.buttonPosition) updateAllButtonPositions();
    if (changes.showPreviewButton) updatePreviewButtonVisibility();
    if (changes.showSizeBadge) applySizeBadgeSetting();
    if (changes.showVideoControls) updateVideoControls();
    if (changes.blacklistedDomains) applyDomainAccess();
    if (changes.useContextMenu) {
      closeContextMenu();
      rebuildAllMedia();
    }
    if (changes.minWidth) {
      rebuildAllMedia();
    }
    if (changes.autoPictureInPicture) {
      applyAutoPictureInPictureSetting();
    }
    if (changes.pipSubtitleSize || changes.pipSubtitleBackground) {
      documentPipSession?.updateSubtitles();
    }
    if (changes.blockPopups) {
      applyPopupBlockerSetting();
    }
  });
}

/** Check if the current domain is in the blacklist. */
function isCurrentDomainBlacklisted() {
  const hostname = location.hostname.toLowerCase().replace(/\.$/, "");
  const domains = Array.isArray(settings.blacklistedDomains) ? settings.blacklistedDomains : [];
  return domains.some((domain) => {
    if (typeof domain !== "string") return false;
    const normalized = domain
      .toLowerCase()
      .replace(/^\*\./, "")
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    return normalized && (hostname === normalized || hostname.endsWith(`.${normalized}`));
  });
}

/** Enable or disable in-page media controls based on the domain blacklist. */
function applyDomainAccess() {
  const shouldBeActive = !isCurrentDomainBlacklisted();
  if (shouldBeActive === extensionActive) return;
  setExtensionActive(shouldBeActive);
  if (extensionActive) {
    processAllMedia();
    startObserver();
    applyAutoPictureInPictureSetting();
    return;
  }

  mediaMutationObserver?.disconnect();
  closeContextMenu();
  closeFrameStrip();
  setMediaMutationObserver(null);
  applyAutoPictureInPictureSetting();
  document.querySelectorAll("img, video").forEach(cleanupMedia);
  if (documentPipSession) cleanupMedia(documentPipSession.video);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
