import { DEFAULT_BLACKLISTED_DOMAINS, DEFAULT_SETTINGS } from "./shared.js";
import { normalizeAutoPipStyle } from "./src/shared/settings.js";
import { FRAME_CAPTURE_COMMAND, FRAME_STRIP_COMMAND } from "./src/shared/frame-shortcut.js";

const CAPTURE_TYPES = ["jpg", "png", "webp"];
const STATUS_CLEAR_MS = 2500;

// Boolean settings rendered as switches: storage key -> checkbox element ID.
const SWITCHES = {
  showSaveAs: "saveAs",
  showPreviewButton: "showPreview",
  showSizeBadge: "showSizeBadge",
  showVideoControls: "showVideoControls",
  autoPictureInPicture: "autoPictureInPicture",
  blockPopups: "blockPopups",
};

const get = (id) => document.getElementById(id);
get("extensionVersion").textContent = chrome.runtime.getManifest().version;
const shortcutButtons = [
  { command: FRAME_CAPTURE_COMMAND, button: get("frameCaptureShortcut"), label: "frame capture" },
  { command: FRAME_STRIP_COMMAND, button: get("frameStripShortcut"), label: "frame strip" },
];
chrome.commands
  .getAll()
  .then((commands) => {
    for (const { command, button, label } of shortcutButtons) {
      const shortcut = commands.find(({ name }) => name === command)?.shortcut;
      if (shortcut) {
        button.textContent = shortcut;
        button.setAttribute("aria-label", `Change ${label} shortcut (${shortcut})`);
      } else {
        button.setAttribute("aria-label", `Set ${label} shortcut`);
      }
    }
  })
  .catch(() => {});
function openShortcutSettings() {
  chrome.tabs.create({ url: "chrome://extensions/shortcuts" }).catch((error) => {
    setStatus(`Could not open shortcuts: ${error.message}`, { tone: "error" });
  });
}
for (const { button } of shortcutButtons) button.addEventListener("click", openShortcutSettings);
let blacklistedDomains = [...DEFAULT_SETTINGS.blacklistedDomains];
let statusTimer = null;

/** Show a status message; transient messages clear themselves. */
function setStatus(message, { tone = "info", persist = false } = {}) {
  const status = get("status");
  status.textContent = message;
  status.dataset.tone = tone;
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = null;
  if (persist || !message) return;
  statusTimer = setTimeout(() => {
    if (status.textContent !== message) return;
    if (get("settingsForm").dataset.dirty === "true") {
      setStatus("Unsaved changes", { tone: "pending", persist: true });
      return;
    }
    status.textContent = "";
    delete status.dataset.tone;
  }, STATUS_CLEAR_MS);
}

function setDirty(dirty) {
  get("settingsForm").dataset.dirty = String(dirty);
  if (dirty) setStatus("Unsaved changes", { tone: "pending", persist: true });
}

/** Button position only applies to hover buttons. */
function syncControlStyle() {
  const usesMenu = get("useContextMenu").checked;
  get("position").disabled = usesMenu;
  get("positionRow").classList.toggle("is-disabled", usesMenu);
}

function syncAutoPipStyle() {
  const disabled = !get("autoPictureInPicture").checked;
  get("autoPictureInPictureStyle").disabled = disabled;
  get("autoPictureInPictureStyleRow").classList.toggle("is-disabled", disabled);
}

function saveOptions(event) {
  event?.preventDefault();
  const minWidth = Number.parseInt(get("minWidth").value, 10);
  const switches = Object.fromEntries(
    Object.entries(SWITCHES).map(([key, id]) => [key, get(id).checked]),
  );

  chrome.storage.sync.set(
    {
      ...switches,
      buttonPosition: get("position").value,
      downloadFolder: "",
      useContextMenu: get("useContextMenu").checked,
      captureType: get("captureType").value,
      autoPictureInPictureStyle: normalizeAutoPipStyle(get("autoPictureInPictureStyle").value),
      blacklistedDomains,
      minWidth: Number.isFinite(minWidth) && minWidth >= 0 ? minWidth : DEFAULT_SETTINGS.minWidth,
    },
    () => {
      if (chrome.runtime.lastError) {
        setStatus(`Could not save: ${chrome.runtime.lastError.message}`, { tone: "error" });
        return;
      }
      setDirty(false);
      setStatus("Settings saved.", { tone: "success" });
    },
  );
}

function restoreOptions() {
  chrome.storage.sync.remove(["maxConcurrentDownloads", "downloadFolder"]);
  chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
    Object.entries(SWITCHES).forEach(([key, id]) => {
      get(id).checked = Boolean(items[key] ?? DEFAULT_SETTINGS[key]);
    });
    get("position").value = items.buttonPosition;
    get("useContextMenu").checked = items.useContextMenu === true;
    get("useHoverButtons").checked = items.useContextMenu !== true;
    get("captureType").value = CAPTURE_TYPES.includes(items.captureType)
      ? items.captureType
      : DEFAULT_SETTINGS.captureType;
    get("minWidth").value = items.minWidth;
    get("autoPictureInPictureStyle").value = normalizeAutoPipStyle(items.autoPictureInPictureStyle);
    blacklistedDomains = normalizeDomainList(items.blacklistedDomains);
    renderBlacklist();
    syncControlStyle();
    syncAutoPipStyle();
    setDirty(false);
  });
}

function normalizeDomain(value) {
  if (typeof value !== "string") return null;
  const input = value.trim().toLowerCase().replace(/^\*\./, "");
  if (!input) return null;
  try {
    const hostname = new URL(input.includes("://") ? input : `https://${input}`).hostname
      .replace(/^www\./, "")
      .replace(/\.$/, "");
    if (
      !/^[a-z0-9.-]+$/.test(hostname) ||
      hostname.split(".").some((part) => !part || part.startsWith("-") || part.endsWith("-")) ||
      (!hostname.includes(".") && hostname !== "localhost")
    ) {
      return null;
    }
    return hostname;
  } catch {
    return null;
  }
}

function normalizeDomainList(domains) {
  if (!Array.isArray(domains)) return [...DEFAULT_BLACKLISTED_DOMAINS];
  return [...new Set(domains.map(normalizeDomain).filter(Boolean))];
}

const REMOVE_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
  '<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" ' +
  'stroke-linecap="round" fill="none"/></svg>';

function renderBlacklist() {
  const list = get("blacklist");
  list.replaceChildren();
  blacklistedDomains.forEach((domain) => {
    const row = document.createElement("li");
    row.className = "opt-domain-item";
    const name = document.createElement("span");
    name.className = "opt-domain-name";
    name.textContent = domain;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "opt-icon-button";
    remove.innerHTML = REMOVE_ICON;
    remove.title = "Remove";
    remove.setAttribute("aria-label", `Remove ${domain}`);
    remove.addEventListener("click", () => {
      const index = blacklistedDomains.indexOf(domain);
      blacklistedDomains = blacklistedDomains.filter((item) => item !== domain);
      renderBlacklist();
      persistBlacklist(`Removed ${domain}.`);
      // Keep keyboard focus in the list after the row disappears.
      const buttons = list.querySelectorAll(".opt-icon-button");
      (buttons[Math.min(index, buttons.length - 1)] || get("blacklistDomain")).focus();
    });
    row.append(name, remove);
    list.appendChild(row);
  });
  if (!blacklistedDomains.length) {
    const empty = document.createElement("li");
    empty.className = "opt-domain-empty";
    empty.textContent = "Controls are enabled on every site.";
    list.appendChild(empty);
  }
}

function addBlacklistDomain() {
  const input = get("blacklistDomain");
  const domain = normalizeDomain(input.value);
  if (!domain) {
    setStatus("Enter a valid domain, such as example.com.", { tone: "error" });
    input.focus();
    return;
  }
  if (blacklistedDomains.includes(domain)) {
    setStatus(`${domain} is already in the list.`, { tone: "error" });
    return;
  }
  blacklistedDomains.push(domain);
  blacklistedDomains.sort();
  input.value = "";
  renderBlacklist();
  persistBlacklist(`Added ${domain}.`);
}

function resetBlacklist() {
  blacklistedDomains = [...DEFAULT_BLACKLISTED_DOMAINS].sort();
  renderBlacklist();
  persistBlacklist("Default sites restored.");
}

/** The site list saves immediately, independent of the Save button. */
function persistBlacklist(message) {
  chrome.storage.sync.set({ blacklistedDomains }, () => {
    if (chrome.runtime.lastError) {
      setStatus(`Could not save: ${chrome.runtime.lastError.message}`, { tone: "error" });
      return;
    }
    setStatus(message, { tone: "success" });
  });
}

function onFormEdit(event) {
  // Typing a domain is not a pending settings change; Add saves it directly.
  if (event.target.id === "blacklistDomain") return;
  if (event.target.name === "controlStyle") syncControlStyle();
  if (event.target.id === "autoPictureInPicture") syncAutoPipStyle();
  setDirty(true);
}

document.addEventListener("DOMContentLoaded", restoreOptions);
get("settingsForm").addEventListener("submit", saveOptions);
get("settingsForm").addEventListener("input", onFormEdit);
get("settingsForm").addEventListener("change", onFormEdit);
get("addBlacklistDomain").addEventListener("click", addBlacklistDomain);
get("resetBlacklist").addEventListener("click", resetBlacklist);
get("blacklistDomain").addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  addBlacklistDomain();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  get("settingsForm").requestSubmit();
});
