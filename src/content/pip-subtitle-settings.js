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
    options: { shadow: "Shadow", translucent: "Translucent", solid: "Black" },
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
    const field = pipDocument.createElement("fieldset");
    const legend = pipDocument.createElement("legend");
    const group = pipDocument.createElement("div");
    legend.textContent = label;
    group.className = "pip-caption-choices";
    const radios = Object.fromEntries(
      Object.entries(options).map(([value, text]) => {
        const choice = pipDocument.createElement("label");
        const radio = pipDocument.createElement("input");
        const name = pipDocument.createElement("span");
        radio.type = "radio";
        radio.name = key;
        radio.value = value;
        name.textContent = text;
        choice.append(radio, name);
        group.append(choice);
        return [value, radio];
      }),
    );
    field.append(legend, group);
    field.addEventListener(
      "change",
      (event) => {
        const { value } = event.target;
        if (radios[value] !== event.target) return;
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
    menu.append(field);
    return { key, attribute, radios };
  });
  menu.append(status);

  const update = () => {
    for (const { key, attribute, radios } of fields) {
      const value = Object.hasOwn(radios, settings[key]) ? settings[key] : DEFAULT_SETTINGS[key];
      radios[value].checked = true;
      pipDocument.body.dataset[attribute] = value;
    }
  };
  update();
  return { menu, update };
}
