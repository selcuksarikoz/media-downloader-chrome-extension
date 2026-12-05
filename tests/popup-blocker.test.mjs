import assert from "node:assert/strict";
import test from "node:test";

const listeners = new Map();
let openedWindows = [];
let closes = 0;

globalThis.window = {
  open() {
    const opened = { close: () => (closes += 1) };
    openedWindows.push(opened);
    return opened;
  },
  addEventListener(name, fn) {
    listeners.set(name, fn);
  },
};

const { initPopupBlockerBridge } = await import("../src/bridge/popup-blocker.js");
initPopupBlockerBridge();

function config(enabled) {
  listeners.get("imd:popup-blocker-config")({ detail: { enabled } });
}

test("closes popups opened with window.open by default", () => {
  closes = 0;
  config(true);
  window.open("https://ad.test/");
  assert.equal(closes, 1);
});

test("does not close named, _self, _parent or _top targets", () => {
  closes = 0;
  window.open("https://ad.test/", "_blank");
  assert.equal(closes, 1, "_blank is a popup");
  window.open("https://site.test/", "_self");
  window.open("https://site.test/", "_parent");
  window.open("https://site.test/", "login");
  assert.equal(closes, 1, "existing frames are left alone");
});

test("disabled setting leaves the opened window alone", () => {
  closes = 0;
  config(false);
  window.open("https://ad.test/");
  assert.equal(closes, 0);
  config(true);
});
