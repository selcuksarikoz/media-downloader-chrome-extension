import { isolateActionGroupEvents } from "./action-ui.js";
import { CAPTURE_ICON, DOWNLOAD_ICON } from "./constants.js";
import { formatFrameTime } from "./frame-strip-export.js";

function stripButton(label, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `imd-strip-button ${className}`;
  button.textContent = label;
  return button;
}

export function createFrameStripView({ onAdd, onSave, onRemove, onClose, signal }) {
  const element = document.createElement("section");
  element.className = "imd-frame-strip";
  element.popover = "manual";
  element.setAttribute("aria-label", "Frame strip");
  isolateActionGroupEvents(element);
  const header = document.createElement("header");
  const heading = document.createElement("div");
  heading.className = "imd-strip-heading";
  const title = document.createElement("h2");
  title.textContent = "Frame strip";
  const count = document.createElement("span");
  count.setAttribute("aria-live", "polite");
  heading.append(title, count);
  const add = stripButton("", "imd-strip-add");
  const save = stripButton("", "imd-strip-save");
  const addLabel = document.createElement("span");
  const saveLabel = document.createElement("span");
  add.innerHTML = CAPTURE_ICON;
  save.innerHTML = DOWNLOAD_ICON;
  add.append(addLabel);
  save.append(saveLabel);
  const close = stripButton("×", "imd-strip-close");
  close.setAttribute("aria-label", "Close frame strip");
  header.append(heading, add, save, close);

  const empty = document.createElement("p");
  empty.className = "imd-strip-empty";
  empty.textContent = "Play or seek the video, then add the frames you want.";
  const list = document.createElement("ol");
  list.className = "imd-strip-frames";
  list.setAttribute("aria-label", "Captured frames");
  element.append(header, empty, list);

  add.addEventListener("click", onAdd, { signal });
  save.addEventListener("click", onSave, { signal });
  close.addEventListener("click", onClose, { signal });
  element.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    },
    { signal },
  );
  const urls = new Map();
  const framesByButton = new WeakMap();
  list.addEventListener(
    "click",
    (event) => {
      const frame = framesByButton.get(event.target);
      if (frame) onRemove(frame);
    },
    { signal },
  );
  const render = (frames, addedFrame) => {
    count.textContent = `${frames.length} ${frames.length === 1 ? "frame" : "frames"}`;
    for (const [frame, url] of urls) {
      if (frames.includes(frame)) continue;
      URL.revokeObjectURL(url);
      urls.delete(frame);
    }
    empty.hidden = frames.length > 0;
    list.hidden = frames.length === 0;
    list.replaceChildren(
      ...frames.map((frame) => {
        if (!urls.has(frame)) urls.set(frame, URL.createObjectURL(frame.blob));
        const time = formatFrameTime(frame.time);
        const item = document.createElement("li");
        const image = document.createElement("img");
        const footer = document.createElement("div");
        const stamp = document.createElement("span");
        const remove = stripButton("×", "imd-strip-remove");
        image.decoding = "async";
        image.src = urls.get(frame);
        image.alt = "";
        stamp.textContent = time;
        remove.setAttribute("aria-label", `Remove frame at ${time}`);
        framesByButton.set(remove, frame);
        footer.append(stamp, remove);
        item.append(image, footer);
        return item;
      }),
    );
    if (addedFrame) {
      const card = list.children[frames.indexOf(addedFrame)];
      card.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        container: "nearest",
        behavior: "instant",
      });
    }
  };
  const sync = ({ capturing, saving, full, empty: noFrames }) => {
    add.disabled = capturing || saving || full;
    addLabel.textContent = capturing ? "Adding…" : "Add frame";
    add.title = full ? "Remove a frame to add another" : "";
    save.disabled = capturing || saving || noFrames;
    saveLabel.textContent = saving ? "Saving…" : "Save strip";
    list.querySelectorAll(".imd-strip-remove").forEach((button) => {
      button.disabled = saving;
    });
  };
  const destroy = () => {
    element.remove();
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls.clear();
  };
  return { element, add, render, sync, destroy };
}
