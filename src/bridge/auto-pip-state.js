export let autoPipBridgeEnabled = false;
export let autoPipBridgeVideoId = "";
export let autoPipPageHandler = null;

export function setAutoPipBridgeEnabled(value) {
  autoPipBridgeEnabled = value;
}

export function setAutoPipBridgeVideoId(value) {
  autoPipBridgeVideoId = value;
}

export function setAutoPipPageHandler(handler) {
  autoPipPageHandler = handler;
}

export const pipTrackHandlers = new Map();

export function setPipTrackHandler(action, handler) {
  if (typeof handler === "function") pipTrackHandlers.set(action, handler);
  else pipTrackHandlers.delete(action);
}
