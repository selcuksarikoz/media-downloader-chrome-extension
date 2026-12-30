export const PIP_PLAYER_STYLES = `
  body {
    --ink: #f7f8ff;
    --quiet: #d3d9eb;
    --panel: #151927;
    --accent: #b6c8ff;
    --caption-bottom: 7%;
    color: var(--ink);
    color-scheme: dark;
    font: 13px/1.35 system-ui, sans-serif;
    margin: 0;
    background: #080a10;
  }
  body[data-paused="true"], body:hover, body:focus-within,
  body:has(.pip-caption-settings:popover-open) {
    --caption-bottom: min(45%, 88px);
  }
  body > video {
    display: block !important;
    position: absolute !important;
    inset: 0 !important;
    width: 100% !important;
    height: 100% !important;
    max-width: none !important;
    max-height: none !important;
    margin: 0 !important;
    object-fit: contain !important;
    transform: none !important;
    z-index: 0 !important;
  }
  body > video::-webkit-media-controls { display: none !important; }
  body > video::-webkit-media-text-track-container { opacity: 0 !important; }
  #imd-pip-captions {
    color: #f7f8ff;
    font: 600 clamp(14px, 3.9vw, 29px)/1.28 system-ui, sans-serif;
    text-shadow: 0 1px 2px #000, 0 2px 5px #000, 0 0 2px #000;
  }
  body[data-caption-size="small"] #imd-pip-captions {
    font-size: clamp(12px, 3.1vw, 23px);
  }
  body[data-caption-size="large"] #imd-pip-captions {
    font-size: clamp(17px, 5vw, 38px);
  }
  body[data-caption-background="translucent"] #imd-pip-captions span {
    background-color: rgb(0 0 0 / 65%);
  }
  body[data-caption-background="solid"] #imd-pip-captions span {
    background-color: #000;
    text-shadow: none;
  }
  #imd-pip-captions {
    position: absolute;
    inset: auto 5% var(--caption-bottom);
    z-index: 1;
    text-align: center;
    pointer-events: none;
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  #imd-pip-captions span {
    padding: 0 .22em;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  #imd-pip-captions span:empty { display: none; }
  .pip-controls {
    position: absolute;
    inset: auto 0 0;
    z-index: 2;
    box-sizing: border-box;
    padding: 20px 12px 10px;
    background: linear-gradient(transparent, rgb(8 10 16 / 93%) 55%);
    opacity: 0;
    pointer-events: none;
    transition: opacity 140ms ease;
  }
  body[data-paused="true"] .pip-controls, body:hover .pip-controls,
  body:focus-within .pip-controls, body:has(.pip-caption-settings:popover-open) .pip-controls {
    opacity: 1;
    pointer-events: auto;
  }
  .pip-timeline {
    --played: 0%;
    appearance: none;
    display: block;
    width: 100%;
    height: 20px;
    margin: 0 0 2px;
    background: transparent;
    cursor: pointer;
  }
  .pip-timeline::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 4px;
    background: linear-gradient(to right, var(--accent) var(--played), rgb(247 248 255 / 28%) var(--played));
  }
  .pip-timeline::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    margin-top: -4px;
    border-radius: 50%;
    background: var(--accent);
  }
  .pip-timeline:disabled { opacity: .4; cursor: default; }
  .pip-timeline:disabled::-webkit-slider-thumb { visibility: hidden; }
  .pip-controls-row { display: flex; align-items: center; gap: 4px; }
  .pip-button {
    display: grid;
    place-items: center;
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    color: inherit;
    background: transparent;
    cursor: pointer;
  }
  .pip-button[hidden] { display: none; }
  .pip-button:disabled { opacity: .4; cursor: default; }
  .pip-button svg { width: 16px; height: 16px; }
  .pip-button:enabled:hover, .pip-button[aria-expanded="true"] { background: rgb(247 248 255 / 17%); }
  .pip-button.pip-play { color: #141b32; background: var(--ink); }
  .pip-button.pip-play:hover { background: var(--accent); }
  .pip-time {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: end;
    color: var(--quiet);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .pip-caption-settings {
    inset: 12px 12px auto auto;
    margin: 0;
    box-sizing: border-box;
    padding: 10px;
    width: min(260px, calc(100vw - 24px));
    max-height: min(calc(100vh - 24px), max(56px, calc(100vh - 96px)));
    overflow: auto;
    border: 1px solid rgb(247 248 255 / 20%);
    border-radius: 10px;
    background: var(--panel);
    color: var(--ink);
    box-shadow: 0 5px 24px rgb(0 0 0 / 40%);
  }
  .pip-caption-settings fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .pip-caption-settings fieldset + fieldset { margin-top: 9px; }
  .pip-caption-settings legend {
    padding: 0 0 5px;
    color: var(--quiet);
    font-weight: 600;
  }
  .pip-caption-choices {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 3px;
    padding: 3px;
    border-radius: 7px;
    background: #252c40;
  }
  .pip-caption-choices label { position: relative; display: grid; }
  .pip-caption-choices input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .pip-caption-choices span {
    display: grid;
    place-items: center;
    min-height: 27px;
    padding: 2px 3px;
    border-radius: 5px;
    color: var(--quiet);
    font-size: 11px;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .pip-caption-choices label:hover span { background: rgb(247 248 255 / 10%); }
  .pip-caption-choices input:checked + span {
    background: var(--accent);
    color: #141b32;
    font-weight: 600;
  }
  .pip-caption-choices input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: -2px;
  }
  .pip-caption-choices input:checked:focus-visible + span { outline-color: #243252; }
  .pip-caption-settings p { margin: 5px 0 0; color: var(--quiet); font-size: 12px; }
  .pip-caption-settings p:empty { display: none; }
  :is(.pip-button, .pip-timeline):focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (max-height: 250px) {
    .pip-caption-settings {
      padding: 7px;
      max-height: min(calc(100vh - 24px), 126px);
    }
    .pip-caption-settings legend { padding-bottom: 3px; font-size: 12px; }
    .pip-caption-settings fieldset + fieldset { margin-top: 6px; }
    .pip-caption-choices span { min-height: 23px; padding: 1px 2px; }
  }
  @media (max-width: 260px) {
    .pip-controls { padding-inline: 5px; }
    .pip-controls-row { flex-wrap: wrap; }
    .pip-caption-choices span { font-size: 10px; }
  }
  @media (prefers-reduced-motion: reduce) { .pip-controls { transition: none; } }
`;
