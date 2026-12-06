import assert from "node:assert/strict";
import test from "node:test";

globalThis.document = {
  createElement() {
    const classes = new Set();
    return {
      className: "",
      textContent: "",
      style: {},
      offsetHeight: 24,
      classList: {
        toggle(name, force) {
          const next = force === undefined ? !classes.has(name) : Boolean(force);
          if (next) classes.add(name);
          else classes.delete(name);
          return next;
        },
        contains(name) {
          return classes.has(name);
        },
      },
    };
  },
};

const {
  createSizeBadge,
  formatImageSize,
  positionSizeBadge,
  setSizeBadgeHover,
  isMediaInViewportLayer,
} = await import("../src/content/size-badge.js");

test("badge uses the shared class and an optional modifier", () => {
  const badge = createSizeBadge("1072×1818");
  assert.equal(badge.className, "imd-size-label");
  assert.equal(badge.textContent, "1072×1818");
  assert.equal(
    createSizeBadge("x", "imd-lightbox-size").className,
    "imd-size-label imd-lightbox-size",
  );
});

test("badge is placed six pixels inside the bottom-left corner", () => {
  const badge = createSizeBadge("10×10");
  positionSizeBadge(badge, { top: 120, left: 40, height: 300 });
  assert.equal(badge.style.top, "390px");
  assert.equal(badge.style.left, "46px");
});

test("badge stays on screen for media starting above the viewport", () => {
  const badge = createSizeBadge("10×10");
  positionSizeBadge(badge, { top: -100, left: -20, height: 50 });
  assert.equal(badge.style.top, "6px");
  assert.equal(badge.style.left, "6px");
});

test("badge stacks just above the media's outermost stacking layer", () => {
  globalThis.document.documentElement = { nodeName: "HTML" };
  const styles = new Map([
    ["img", { position: "static", zIndex: "auto" }],
    ["card", { position: "relative", zIndex: "4" }],
    ["overlay", { position: "fixed", zIndex: "1000" }],
  ]);
  globalThis.getComputedStyle = (element) => styles.get(element.name);

  const media = { name: "img", parentElement: null };
  const card = { name: "card", parentElement: null };
  const overlay = { name: "overlay", parentElement: null };
  media.parentElement = card;
  card.parentElement = overlay;
  overlay.parentElement = globalThis.document.documentElement;

  const badge = createSizeBadge("10×10");
  positionSizeBadge(badge, { top: 10, left: 10, height: 100 }, media);
  assert.equal(badge.style.zIndex, "1001");
});

test("absolute badge follows the document while scrolling", () => {
  globalThis.window = { scrollX: 5, scrollY: 200 };
  const badge = createSizeBadge("10×10");
  positionSizeBadge(badge, { top: 100, left: 20, height: 50 }, null, { absolute: true });
  assert.equal(badge.style.top, "320px");
  assert.equal(badge.style.left, "31px");
});

test("badge is dimmed until hovered", () => {
  const badge = createSizeBadge("10×10");
  assert.equal(badge.classList.contains("imd-size-hover"), false);
  setSizeBadgeHover(badge, true);
  assert.equal(badge.classList.contains("imd-size-hover"), true);
  setSizeBadgeHover(badge, false);
  assert.equal(badge.classList.contains("imd-size-hover"), false);
});

test("detects media that scrolls with a fixed overlay", () => {
  const styles = new Map([
    ["img", { position: "static", zIndex: "auto" }],
    ["overlay", { position: "fixed", zIndex: "100" }],
  ]);
  globalThis.getComputedStyle = (element) => styles.get(element.name);

  const media = { name: "img", parentElement: null };
  const overlay = { name: "overlay", parentElement: null };
  media.parentElement = overlay;

  assert.equal(isMediaInViewportLayer(media), true);
  styles.set("overlay", { position: "relative", zIndex: "1" });
  assert.equal(isMediaInViewportLayer(media), false);
});

test("dimension text has no spaces", () => {
  assert.equal(formatImageSize(1072, 1818), "1072×1818");
});
