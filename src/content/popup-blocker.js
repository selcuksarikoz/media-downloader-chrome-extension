import { POPUP_BLOCKER_CONFIG_EVENT } from "./constants.js";
import { settings } from "./state.js";

/** Mirror the popup-blocker setting into the MAIN-world bridge. */
export function applyPopupBlockerSetting(enabled = settings.blockPopups) {
  window.dispatchEvent(
    new CustomEvent(POPUP_BLOCKER_CONFIG_EVENT, {
      detail: { enabled: enabled !== false },
    }),
  );
}
