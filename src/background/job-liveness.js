/**
 * Decide whether a persisted "recording" blob job still belongs to a live page.
 *
 * Interrupted-job recovery exists for closed or crashed tabs. A service worker
 * restart, or a content port that reconnects, must not finalize a job the page
 * is still recording: that opens the Save As dialog for a partial file while
 * the recorder keeps running and resurrects an unnamed job from later chunks.
 */
import { BLOB_JOB_ACTIVE_ACTION } from "../shared/events.js";

const TAB_PROBE_TIMEOUT_MS = 3000;

/** True when any connected blob-store port has sent messages for this job. */
export function isJobClaimedByPort(portJobSets, jobId) {
  for (const jobIds of portJobSets.values()) {
    if (jobIds.has(jobId)) return true;
  }
  return false;
}

/** Ask the job's source tab whether it is still recording/finalizing the job. */
export function isJobActiveInTab(tabId, jobId, timeout = TAB_PROBE_TIMEOUT_MS) {
  if (!Number.isInteger(tabId) || tabId < 0 || typeof chrome?.tabs?.sendMessage !== "function") {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer;
    const finish = (active) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(active);
    };
    timer = setTimeout(() => finish(false), timeout);
    try {
      chrome.tabs.sendMessage(tabId, { action: BLOB_JOB_ACTIVE_ACTION, jobId }, (response) => {
        // No frame answering (tab closed, navigated, or job finished) leaves
        // lastError set; treat that as an abandoned job.
        if (chrome.runtime.lastError) {
          finish(false);
          return;
        }
        finish(response?.ok === true && response.active === true);
      });
    } catch {
      finish(false);
    }
  });
}

/** True when a live port or the source tab still owns this recording job. */
export async function isJobStillOwned(portJobSets, meta) {
  if (!meta?.jobId) return false;
  if (isJobClaimedByPort(portJobSets, meta.jobId)) return true;
  return isJobActiveInTab(meta.tabId, meta.jobId);
}
