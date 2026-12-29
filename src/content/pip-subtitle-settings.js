import { DEFAULT_SETTINGS } from "../shared/settings.js";
import { settings } from "./state.js";

const SUBTITLE_FIELDS = [
  {
    key: "pipSubtitleSize",
    attribute: "captionSize",
    label: "Text size",
    options: { small: "Small", medium: "Medium", large: "Large" },
  },
  {
    key: "pipSubtitleBackground",
    attribute: "captionBackground",
    label: "Background",
    options: { shadow: "Text shadow", translucent: "Translucent", solid: "Solid black" },
  },
];

export function createSubtitleSettings(pipDocument, button, signal) {
  const menu = pipDocument.createElement("div");
  menu.id = "imd-pip-subtitle-settings";
  menu.className = "pip-caption-settings";
  menu.popover = "auto";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Subtitle appearance");
  button.popoverTargetElement = menu;
  button.setAttribute("aria-expanded", "false");
  menu.addEventListener(
    "toggle",
    (event) => button.setAttribute("aria-expanded", String(event.newState === "open")),
    { signal },
  );

  const status = pipDocument.createElement("p");
  status.setAttribute("role", "status");
  const fields = SUBTITLE_FIELDS.map(({ key, attribute, label, options }) => {
    const row = pipDocument.createElement("label");
    const name = pipDocument.createElement("span");
    name.textContent = label;
    const select = pipDocument.createElement("select");
    for (const [value, text] of Object.entries(options)) {
      const option = pipDocument.createElement("option");
      option.value = value;
      option.textContent = text;
      select.append(option);
    }
    select.addEventListener(
      "change",
      () => {
        const value = select.value;
        pipDocument.body.dataset[attribute] = value;
        status.textContent = "";
        const showError = () => {
          status.textContent = "Could not save this preference.";
        };
        try {
          chrome.storage.sync.set({ [key]: value }, () => {
            if (chrome.runtime.lastError) showError();
          });
        } catch {
          showError();
        }
      },
      { signal },
    );
    row.append(name, select);
    menu.append(row);
    return { key, attribute, options, select };
  });
  menu.append(status);

  const update = () => {
    for (const { key, attribute, options, select } of fields) {
      const value = Object.hasOwn(options, settings[key]) ? settings[key] : DEFAULT_SETTINGS[key];
      select.value = value;
      pipDocument.body.dataset[attribute] = value;
    }
  };
  update();
  return { menu, update };
}
