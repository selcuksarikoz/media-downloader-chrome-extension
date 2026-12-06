import assert from "node:assert/strict";
import test from "node:test";

/** Minimal DOM + timer stubs so the toast module can run in Node. */
const appendedToasts = [];
const scheduledTimers = new Map();
let nextTimerId = 1;

globalThis.setTimeout = (fn, delay) => {
  const id = nextTimerId++;
  scheduledTimers.set(id, { fn, delay });
  return id;
};
globalThis.clearTimeout = (id) => {
  scheduledTimers.delete(id);
};

globalThis.document = {
  createElement() {
    const el = {
      textContent: "",
      className: "",
      _classes: new Set(),
      attributes: new Map(),
      setAttribute(name, value) {
        this.attributes.set(name, value);
      },
      getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
      },
      classList: {
        add(name) {
          el._classes.add(name);
        },
        remove(name) {
          el._classes.delete(name);
        },
        toggle(name, force) {
          const next = force === undefined ? !el._classes.has(name) : Boolean(force);
          if (next) el._classes.add(name);
          else el._classes.delete(name);
          return next;
        },
        contains(name) {
          return el._classes.has(name);
        },
      },
    };
    return el;
  },
  documentElement: {
    appendChild(el) {
      appendedToasts.push(el);
    },
  },
};

const { showToast } = await import("../src/content/toast.js");
const { setLightboxOpen } = await import("../src/content/state.js");

test("showToast adds the lightbox offset class while the lightbox is open", () => {
  setLightboxOpen(true);
  showToast("Frame captured.");

  const toast = appendedToasts.at(-1);
  assert.equal(toast.textContent, "Frame captured.");
  assert.equal(toast.getAttribute("role"), "alert");
  assert.equal(toast.className, "imd-toast");
  assert.equal(toast.classList.contains("imd-toast-lightbox"), true);
  assert.equal(toast.classList.contains("imd-toast-show"), true);
  assert.equal(scheduledTimers.size, 1, "the 4s dismissal timer is still scheduled");
  setLightboxOpen(false);
});

test("showToast omits the lightbox offset class when the lightbox is closed", () => {
  setLightboxOpen(false);
  showToast("Copied to clipboard.");

  const toast = appendedToasts.at(-1);
  assert.equal(toast.classList.contains("imd-toast-lightbox"), false);
  assert.equal(toast.classList.contains("imd-toast-show"), true);
});

test("a later toast clears the offset class once the lightbox closes", () => {
  setLightboxOpen(true);
  showToast("Frame captured.");
  const toast = appendedToasts.at(-1);
  assert.equal(toast.classList.contains("imd-toast-lightbox"), true);

  setLightboxOpen(false);
  showToast("Copied to clipboard.");
  assert.equal(toast.classList.contains("imd-toast-lightbox"), false);
  assert.equal(toast.classList.contains("imd-toast-show"), true);
});
