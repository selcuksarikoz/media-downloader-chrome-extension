import { ICONS } from "./icons.js";

/**
 * Popup list row rendering. A row is created once per media item and then
 * updated in place: `updateRowDetails` when the item's metadata changes and
 * `applyRowState` on every job status/progress update. Clicks are handled by
 * delegation in popup.js through each button's `data-action`.
 */

export const ACTIVE_STATES = new Set(["started", "downloading"]);

export function createRow(item) {
  const row = document.createElement("li");
  row.className = "row";
  row.dataset.videoId = item.id;
  row.innerHTML = `
    <div class="thumb"></div>
    <div class="row-main">
      <p class="row-title"></p>
      <p class="row-meta"></p>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" hidden>
        <span class="progress-fill"></span>
      </div>
    </div>
    <div class="row-actions">
      <span class="row-primary"></span>
      <button type="button" class="icon-button row-remove" data-action="remove">
        ${ICONS.remove}
      </button>
    </div>`;
  return row;
}

export function updateRowDetails(row, item) {
  const title = getItemTitle(item);
  const titleEl = row.querySelector(".row-title");
  titleEl.textContent = title;
  titleEl.title =
    item.pageTitle && item.pageTitle !== title ? `${title}\n${item.pageTitle}` : title;
  row.dataset.details = formatItemDetails(item);
  row.dataset.title = title;
  row.querySelector(".row-remove").setAttribute("aria-label", `Remove ${title} from list`);
  updateThumbnail(row.querySelector(".thumb"), item);
  // Details are part of the meta line, which also reflects the job state.
  if (row.dataset.state) refreshMeta(row);
}

/**
 * @param {HTMLElement} row
 * @param {{ state: string, progress?: number|null, message?: string, cancellable?: boolean }} view
 */
export function applyRowState(row, view) {
  row.dataset.state = view.state;
  row.dataset.message = view.message || "";
  row.dataset.progress = Number.isFinite(view.progress) ? String(clampPercent(view.progress)) : "";

  updateProgress(row.querySelector(".progress"), view);
  refreshMeta(row);
  const primaryKey = `${view.state}:${Boolean(view.cancellable)}:${row.dataset.title}`;
  if (row.dataset.primary !== primaryKey) {
    row.dataset.primary = primaryKey;
    renderPrimary(row, view);
  }
}

function renderPrimary(row, view) {
  const slot = row.querySelector(".row-primary");
  const title = row.dataset.title || "media";
  slot.replaceChildren();
  if (view.state === "complete") {
    slot.innerHTML = `<span class="status-icon is-complete" role="img" aria-label="Saved">${ICONS.check}</span>`;
    return;
  }
  if (ACTIVE_STATES.has(view.state)) {
    if (view.cancellable) {
      slot.append(iconButton("cancel", ICONS.cancel, `Cancel download of ${title}`));
    }
    return;
  }
  const retry = view.state === "error" || view.state === "canceled";
  slot.append(
    iconButton(
      "download",
      retry ? ICONS.retry : ICONS.download,
      `${retry ? "Retry download of" : "Download"} ${title}`,
      "is-primary",
    ),
  );
}

function iconButton(action, icon, label, extraClass = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-button ${extraClass}`.trim();
  button.dataset.action = action;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = icon;
  return button;
}

function refreshMeta(row) {
  const meta = row.querySelector(".row-meta");
  const { state, message, progress, details } = row.dataset;
  const percent = progress ? `${progress}%` : "";
  let text = details;
  if (ACTIVE_STATES.has(state)) {
    const label = message || (state === "started" ? "Starting…" : "Downloading…");
    text = percent && !label.includes(percent) ? `${label} · ${percent}` : label;
  } else if (state === "complete") {
    text = details ? `Saved · ${details}` : "Saved";
  } else if (state === "error") {
    text = message || "Download failed";
  } else if (state === "canceled") {
    text = "Canceled";
  }
  meta.textContent = text;
  meta.title = text;
}

function updateProgress(track, view) {
  const active = ACTIVE_STATES.has(view.state);
  track.hidden = !active;
  if (!active) return;
  const fill = track.querySelector(".progress-fill");
  if (Number.isFinite(view.progress)) {
    const percent = clampPercent(view.progress);
    track.classList.remove("is-indeterminate");
    track.setAttribute("aria-valuenow", String(percent));
    track.setAttribute("aria-label", `Download progress ${percent}%`);
    fill.style.transform = `scaleX(${percent / 100})`;
  } else {
    track.classList.add("is-indeterminate");
    track.removeAttribute("aria-valuenow");
    track.setAttribute("aria-label", "Download in progress");
    fill.style.transform = "";
  }
}

function updateThumbnail(thumb, item) {
  const poster = item.poster || "";
  if (thumb.dataset.src === poster && thumb.firstChild) return;
  thumb.dataset.src = poster;
  const icon = ICONS[item.mediaType] || ICONS.video;
  if (!poster) {
    thumb.innerHTML = icon;
    return;
  }
  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "async";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.addEventListener(
    "error",
    () => {
      if (img.isConnected) thumb.innerHTML = icon;
    },
    { once: true },
  );
  img.src = poster;
  thumb.replaceChildren(img);
}

export function getItemTitle(item) {
  return item.title || `Video ${String(item.id || "").slice(0, 8)}`;
}

/** Secondary line: duration · resolution · source, using only known values. */
export function formatItemDetails(item) {
  const parts = [];
  if (item.direct) {
    parts.push(`${capitalize(item.mediaType || "video")} file`);
  } else {
    if (item.duration > 0 && Number.isFinite(item.duration)) {
      parts.push(formatDuration(item.duration));
    }
    if (item.width && item.height) {
      parts.push(`${Math.min(item.width, item.height)}p`);
    }
    if (item.isAdaptive) parts.push("Adaptive");
  }
  const source = formatSource(item);
  if (source) parts.push(source);
  return parts.join(" · ");
}

function formatSource(item) {
  const label = item.sourceLabel || "";
  if (item.isInstagram || /instagram/i.test(label)) return "Instagram";
  if (label === "Blob stream") return "Stream";
  return label.replace(/^www\./, "");
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function clampPercent(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
