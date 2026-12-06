import test from "node:test";
import assert from "node:assert/strict";
import { createDownloadStepList, resolveDownloadStep } from "../src/content/download-steps.js";

function createFakeDocument() {
  return {
    createElement(tagName) {
      return {
        tagName: String(tagName).toUpperCase(),
        className: "",
        dataset: {},
        children: [],
        parentNode: null,
        textContent: "",
        hidden: false,
        attributes: new Map(),
        appendChild(child) {
          child.parentNode = this;
          this.children.push(child);
          return child;
        },
        removeChild(child) {
          const index = this.children.indexOf(child);
          if (index !== -1) this.children.splice(index, 1);
          child.parentNode = null;
          return child;
        },
        get firstChild() {
          return this.children[0] ?? null;
        },
        setAttribute(name, value) {
          this.attributes.set(name, String(value));
        },
        getAttribute(name) {
          return this.attributes.has(name) ? this.attributes.get(name) : null;
        },
        removeAttribute(name) {
          this.attributes.delete(name);
        },
      };
    },
  };
}

globalThis.document = createFakeDocument();

function stepRows(list) {
  return list.element.children.map((row) => ({
    key: row.dataset.stepKey,
    state: row.dataset.state,
    label: row.children[1].textContent,
    percent: row.children[2].textContent,
    current: row.getAttribute("aria-current"),
  }));
}

test("resolver uses download before finalize for combined Instagram messages", () => {
  assert.deepEqual(
    resolveDownloadStep(
      "Downloading and finalizing Instagram video\u2026",
      "recording",
      "download",
    ),
    { key: "download", label: "Downloading video" },
  );
  assert.deepEqual(resolveDownloadStep("Downloading video\u2026", "progress"), {
    key: "download",
    label: "Downloading video",
  });
  assert.deepEqual(
    resolveDownloadStep("Downloading original tracks independently in parallel\u2026", "recording"),
    { key: "download", label: "Downloading original tracks" },
  );
});

test("resolver classifies mux, record, finalize, and terminal statuses", () => {
  assert.deepEqual(
    resolveDownloadStep("Retrying mux with original segment order\u2026", "recording"),
    { key: "mux", label: "Muxing tracks" },
  );
  assert.deepEqual(resolveDownloadStep("Muxing audio and video with FFmpeg\u2026", "recording"), {
    key: "mux",
    label: "Muxing tracks",
  });
  assert.deepEqual(
    resolveDownloadStep("Retrying with real-time video capture\u2026", "recording"),
    { key: "record", label: "Recording video" },
  );
  assert.deepEqual(resolveDownloadStep("Starting trim recording\u2026", "recording", "trim"), {
    key: "record",
    label: "Recording trim",
  });
  assert.deepEqual(resolveDownloadStep("Saving collected trim\u2026", "recording", "trim"), {
    key: "finalize",
    label: "Finalizing video",
  });
  assert.deepEqual(resolveDownloadStep("Finalizing collected video\u2026", "recording"), {
    key: "finalize",
    label: "Finalizing video",
  });
  assert.deepEqual(resolveDownloadStep("Video downloaded.", "complete"), {
    key: "save",
    label: "Saving video",
  });
  assert.equal(resolveDownloadStep("Video download failed.", "error"), null);
  assert.equal(resolveDownloadStep("Video download canceled.", "canceled"), null);
});

test("full blob download shows prepare, tracks, mux, and save in order", () => {
  const list = createDownloadStepList();
  assert.equal(list.element.hidden, true);
  assert.equal(list.element.getAttribute("aria-label"), "Download steps");

  list.update({ status: "recording", message: "Preparing video download\u2026", percent: 0 });
  list.update({
    status: "recording",
    message: "Downloading original tracks independently in parallel\u2026",
    percent: 5,
  });
  list.update({
    status: "recording",
    message: "Muxing audio and video with FFmpeg\u2026",
    percent: 98,
  });
  list.update({
    status: "recording",
    message: "Retrying mux with original segment order\u2026",
    percent: 98,
  });
  list.update({ status: "complete", message: "Original media tracks muxed.", percent: 100 });

  const rows = stepRows(list);
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Preparing video", "Downloading original tracks", "Muxing tracks", "Saving video"],
  );
  assert.deepEqual(
    rows.map((row) => row.state),
    ["done", "done", "done", "done"],
  );
  assert.equal(rows[0].percent, "0%");
  assert.equal(rows[1].percent, "5%");
  assert.equal(rows[3].percent, "100%");
  assert.ok(rows.every((row) => row.current === null));
});

test("trim steps merge recording and finalize messages into one row each", () => {
  const list = createDownloadStepList();
  list.update({
    status: "recording",
    message: "Starting trim recording\u2026",
    percent: 0,
    isTrimJob: true,
  });
  list.update({
    status: "progress",
    message: "Recording 3.2s\u2026",
    percent: 20,
    isTrimJob: true,
  });
  list.update({
    status: "progress",
    message: "Recording 4.8s\u2026",
    percent: 35,
    isTrimJob: true,
  });
  list.update({
    status: "recording",
    message: "Finalizing saved trim\u2026",
    percent: 35,
    isTrimJob: true,
  });
  list.update({
    status: "recording",
    message: "Saving collected trim\u2026",
    percent: 35,
    isTrimJob: true,
  });
  list.update({
    status: "recording",
    message: "Muxing downloaded tracks\u2026",
    percent: 92,
    isTrimJob: true,
  });
  list.update({
    status: "complete",
    message: "Trim saved.",
    percent: 100,
    isTrimJob: true,
  });

  const rows = stepRows(list);
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Recording trim", "Finalizing video", "Muxing tracks", "Saving video"],
  );
  assert.equal(rows[0].percent, "35%");
  assert.deepEqual(
    rows.map((row) => row.state),
    ["done", "done", "done", "done"],
  );
});

test("direct download shows Downloading video then Saving video at 100%", () => {
  const list = createDownloadStepList();
  list.update({ status: "progress", message: "Downloading video\u2026", percent: 12 });
  list.update({ status: "progress", message: "Downloading video\u2026", percent: 67 });
  list.update({ status: "complete", message: "Video downloaded.", percent: 100 });

  const rows = stepRows(list);
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Downloading video", "Saving video"],
  );
  assert.equal(rows[0].percent, "67%");
  assert.equal(rows[1].percent, "100%");
  assert.deepEqual(
    rows.map((row) => row.state),
    ["done", "done"],
  );
});

test("repeated recording updates and unknown messages merge into one row", () => {
  const list = createDownloadStepList();
  list.update({
    status: "progress",
    message: "Recording 1.0s\u2026",
    percent: 10,
    isTrimJob: true,
  });
  list.update({
    status: "progress",
    message: "Recording 2.0s\u2026",
    percent: 20,
    isTrimJob: true,
  });
  list.update({
    status: "progress",
    message: "Recording 3.0s\u2026",
    percent: 30,
    isTrimJob: true,
  });

  assert.deepEqual(stepRows(list), [
    {
      key: "record",
      state: "active",
      label: "Recording trim",
      percent: "30%",
      current: "step",
    },
  ]);

  list.update({ status: "recording", message: "Contacting media server\u2026", percent: 31 });
  list.update({ status: "recording", message: "Contacting media server again\u2026", percent: 32 });
  const rows = stepRows(list);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].key, "working");
  assert.equal(rows[1].state, "active");
  assert.equal(rows[1].current, "step");
});

for (const status of ["error", "canceled"]) {
  test(`${status} marks the active step failed and keeps rows visible`, () => {
    const list = createDownloadStepList();
    list.update({ status: "recording", message: "Preparing video download\u2026", percent: 0 });
    list.update({ status: "progress", message: "Downloading video\u2026", percent: 40 });
    list.update({ status, message: "Video download failed." });

    const rows = stepRows(list);
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((row) => row.state),
      ["done", "failed"],
    );
    assert.ok(rows.every((row) => row.current === null));
    assert.deepEqual(
      rows.map((row) => row.label),
      ["Preparing video", "Downloading video"],
    );
  });
}

test("reset clears old steps so a reused panel starts a new job fresh", () => {
  const list = createDownloadStepList();
  list.update({ status: "recording", message: "Preparing video download\u2026", percent: 0 });
  list.update({ status: "complete", message: "Video downloaded.", percent: 100 });
  assert.equal(stepRows(list).length, 2);

  list.reset();
  assert.equal(list.element.hidden, true);
  assert.equal(list.element.children.length, 0);

  list.update({
    status: "recording",
    message: "Starting trim recording\u2026",
    percent: 0,
    isTrimJob: true,
  });
  assert.deepEqual(stepRows(list), [
    {
      key: "record",
      state: "active",
      label: "Recording trim",
      percent: "0%",
      current: "step",
    },
  ]);
});
