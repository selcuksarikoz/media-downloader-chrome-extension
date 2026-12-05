import { FETCH_MEDIA_PORT_NAME } from "./constants.js";
import { createRequestId } from "../shared/utils.js";

const FETCH_TIMEOUT_MS = 15_000;

/** Send a one-off message to the worker and read its `{ ok, error }` reply. */
function sendToWorker(message) {
  return new Promise((resolve, reject) => {
    const runtime = globalThis.chrome?.runtime;
    if (typeof runtime?.sendMessage !== "function") {
      reject(new Error("Extension context is unavailable. Reload the page."));
      return;
    }
    runtime.sendMessage(message, (response) => {
      if (runtime.lastError) {
        reject(new Error(runtime.lastError.message));
        return;
      }
      if (response?.ok) {
        resolve(response);
        return;
      }
      reject(new Error(response?.error || "Worker request failed."));
    });
  });
}

/** Fetch with an explicit deadline so a stalled CDN cannot hang an action. */
function fetchBlob(url, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  return fetch(url, { ...init, signal: controller.signal })
    .then((response) => {
      if (!response.ok) throw new Error(`Image fetch failed (${response.status}).`);
      return response.blob();
    })
    .finally(() => clearTimeout(timer));
}

/**
 * Fetch an image from the page context. A content-script fetch normally dies
 * on CORS; the worker can temporarily inject the page's own origin into the
 * response headers so the browser hands over the bytes while still using the
 * page's Referer and cookies (needed by CDN bot challenges).
 */
async function fetchImageBlobWithCorsBypass(url) {
  const requestId = createRequestId("cors");
  await sendToWorker({
    action: "prepareCorsFetch",
    requestId,
    url,
    origin: globalThis.location.origin,
  });
  try {
    return await fetchBlob(url, {
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
    });
  } finally {
    sendToWorker({ action: "releaseCorsFetch", requestId }).catch(() => {});
  }
}

/** Fetch an image URL as a blob, trying the page (with its cookies and
 *  Referer) first, then the CORS-bypass path, then the worker. */
export async function fetchImageBlob(url) {
  try {
    return await fetchBlob(url, { credentials: "include", redirect: "follow", cache: "no-store" });
  } catch {
    try {
      return await fetchImageBlobWithCorsBypass(url);
    } catch {
      return fetchImageBlobViaBackground(url);
    }
  }
}

/** Fetch an image URL as a blob through the background (bypasses CORS). */
export function fetchImageBlobViaBackground(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let port;
    let timeout;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        port?.disconnect();
      } catch {}
      fn(value);
    };
    try {
      port = chrome.runtime.connect({ name: FETCH_MEDIA_PORT_NAME });
    } catch (error) {
      reject(error);
      return;
    }
    timeout = setTimeout(() => settle(reject, new Error("Image fetch timed out.")), FETCH_TIMEOUT_MS);
    port.onMessage.addListener((response) => {
      if (response?.ok && response.data) {
        settle(resolve, new Blob([response.data], { type: response.mimeType || "" }));
      } else {
        settle(reject, new Error(response?.error || "Image fetch failed."));
      }
    });
    port.onDisconnect.addListener(() => {
      settle(
        reject,
        new Error(chrome.runtime.lastError?.message || "Background fetch connection closed."),
      );
    });
    port.postMessage({ action: "fetchMedia", url });
  });
}
