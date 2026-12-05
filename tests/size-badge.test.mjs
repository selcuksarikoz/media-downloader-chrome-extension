import assert from "node:assert/strict";
import test from "node:test";

globalThis.document = {
  createElement() {
    return { className: "", textContent: "", style: {}, offsetHeight: 24 };
  },
};

const { createSizeBadge, formatImageSize, positionSizeBadge } = await import(
  "../src/content/size-badge.js"
);

test("badge uses the shared class and an optional modifier", () => {
  const badge = createSizeBadge("1072×1818");
  assert.equal(badge.className, "imd-size-label");
  assert.equal(badge.textContent, "1072×1818");
  assert.equal(createSizeBadge("x", "imd-lightbox-size").className, "imd-size-label imd-lightbox-size");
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

test("dimension text has no spaces", () => {
  assert.equal(formatImageSize(1072, 1818), "1072×1818");
});
