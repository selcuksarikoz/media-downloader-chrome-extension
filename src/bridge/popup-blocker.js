/**
 * MAIN-world popup blocker.
 *
 * Ad scripts call `window.open()` on a click. Running at document_start lets
 * the bridge intercept the page's own function before those scripts run.
 * Only `window.open` is touched: normal `<a target="_blank">` clicks, the
 * extension's own background tabs, and `window.open` with a named/_self/_top
 * target are left alone.
 */

import { POPUP_BLOCKER_CONFIG_EVENT } from "../shared/events.js";

// Enabled from the first moment so popups fired early in page load are caught;
// the content script disables it again when the user turns the setting off.
let enabled = true;

export function initPopupBlockerBridge() {
  const nativeOpen = window.open;
  if (typeof nativeOpen !== "function") return;

  window.open = function (url, target, features, replace) {
    const opened = nativeOpen.call(this, url, target, features, replace);
    if (!enabled || !opened) return opened;
    const name = typeof target === "string" ? target.toLowerCase() : "";
    if (name === "_self" || name === "_parent" || name === "_top") return opened;
    if (name && name !== "_blank") return opened;
    try {
      if (opened !== window) opened.close();
    } catch {}
    return opened;
  };

  window.addEventListener(POPUP_BLOCKER_CONFIG_EVENT, (event) => {
    enabled = event.detail?.enabled !== false;
  });
}
