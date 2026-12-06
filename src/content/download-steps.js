/**
 * Ordered download/trim step list for the on-page download panel.
 *
 * The resolver is pure so the classification order can be tested without a
 * browser. The controller is a small DOM view with no feature-module imports.
 */

const STEP_LABELS = {
  prepare: "Preparing video",
  download: "Downloading video",
  collect: "Collecting segments",
  record: "Recording video",
  finalize: "Finalizing video",
  mux: "Muxing tracks",
  save: "Saving video",
  working: "Working",
};

const TRIM_RECORD_LABEL = "Recording trim";

/**
 * Map a status event to a stable step key and label.
 *
 * Order matters: "Downloading and finalizing Instagram video…" belongs to the
 * download step, while "Retrying mux…" belongs to the mux step and
 * "Retrying with real-time video capture…" belongs to the record step.
 *
 * @param {string} message
 * @param {string} status recording | progress | complete | error | canceled
 * @param {"download" | "trim"} intent
 * @returns {{ key: string, label: string } | null}
 */
export function resolveDownloadStep(message, status, intent = "download") {
  if (status === "complete") return { key: "save", label: STEP_LABELS.save };
  if (status !== "recording" && status !== "progress") return null;

  const text = String(message || "").toLowerCase();
  const isTrim = intent === "trim";

  if (/mux|ffmpeg/.test(text)) {
    return { key: "mux", label: STEP_LABELS.mux };
  }
  if (/recording|real-time video capture/.test(text)) {
    return {
      key: "record",
      label: isTrim ? TRIM_RECORD_LABEL : STEP_LABELS.record,
    };
  }
  if (/downloading/.test(text)) {
    return {
      key: "download",
      label: /original tracks/.test(text) ? "Downloading original tracks" : STEP_LABELS.download,
    };
  }
  if (/collecting|savable media segment/.test(text)) {
    return { key: "collect", label: STEP_LABELS.collect };
  }
  if (/finalizing|saving collected/.test(text)) {
    return { key: "finalize", label: STEP_LABELS.finalize };
  }
  if (/preparing|starting/.test(text)) {
    return { key: "prepare", label: STEP_LABELS.prepare };
  }

  const fallbackLabel = cleanMessage(message);
  if (!fallbackLabel) return null;
  return { key: "working", label: fallbackLabel };
}

function cleanMessage(message) {
  return String(message || "")
    .replace(/[\u2026]+/g, "")
    .replace(/\.{3,}$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clampPercent(progress) {
  if (!Number.isFinite(progress)) return null;
  return Math.max(0, Math.min(100, Math.round(progress)));
}

/**
 * Create an empty, ordered step list element plus its update controls.
 *
 * @returns {{
 *   element: HTMLUListElement,
 *   update: (state: {
 *     status: string,
 *     message?: string,
 *     percent?: number | null,
 *     isTrimJob?: boolean,
 *   }) => void,
 *   reset: () => void,
 * }}
 */
export function createDownloadStepList() {
  const element = document.createElement("ul");
  element.className = "imd-download-steps";
  element.setAttribute("aria-label", "Download steps");
  element.hidden = true;

  const steps = new Map();
  let activeKey = null;

  function reset() {
    while (element.firstChild) element.removeChild(element.firstChild);
    steps.clear();
    activeKey = null;
    element.hidden = true;
  }

  function createStep(key, label) {
    const row = document.createElement("li");
    row.className = "imd-download-step";
    row.dataset.stepKey = key;

    const indicator = document.createElement("span");
    indicator.className = "imd-download-step-indicator";
    indicator.setAttribute("aria-hidden", "true");

    const labelEl = document.createElement("span");
    labelEl.className = "imd-download-step-label";
    labelEl.textContent = label;

    const percentEl = document.createElement("span");
    percentEl.className = "imd-download-step-percent";

    row.appendChild(indicator);
    row.appendChild(labelEl);
    row.appendChild(percentEl);
    element.appendChild(row);

    const entry = { row, indicator, labelEl, percentEl, percent: null };
    setState(entry, "active");
    return entry;
  }

  function setState(entry, state) {
    entry.row.dataset.state = state;
    entry.indicator.textContent = state === "done" ? "\u2713" : state === "failed" ? "!" : "\u2022";
    if (state === "active") entry.row.setAttribute("aria-current", "step");
    else entry.row.removeAttribute("aria-current");
  }

  function setPercent(entry, progress) {
    const value = clampPercent(progress);
    if (value === null) return;
    entry.percent = entry.percent === null ? value : Math.max(entry.percent, value);
    entry.percentEl.textContent = `${entry.percent}%`;
  }

  function finishActiveStep() {
    if (!activeKey) return;
    const entry = steps.get(activeKey);
    if (entry) setState(entry, "done");
    activeKey = null;
  }

  function update({ status, message, percent, isTrimJob } = {}) {
    if (status === "error" || status === "canceled") {
      if (!activeKey) return;
      const entry = steps.get(activeKey);
      if (entry) setState(entry, "failed");
      activeKey = null;
      return;
    }

    const step = resolveDownloadStep(message, status, isTrimJob ? "trim" : "download");
    if (!step) return;

    let entry = steps.get(step.key);
    if (!entry) {
      finishActiveStep();
      entry = createStep(step.key, step.label);
      steps.set(step.key, entry);
    } else if (step.key === "working") {
      entry.labelEl.textContent = step.label;
    }
    element.hidden = false;
    activeKey = step.key;
    setState(entry, "active");
    setPercent(entry, percent);

    if (status === "complete") {
      if (step.key === "save") setPercent(entry, 100);
      for (const item of steps.values()) setState(item, "done");
      activeKey = null;
    }
  }

  return { element, update, reset };
}
