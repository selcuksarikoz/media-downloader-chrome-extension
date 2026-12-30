import {
  PIP_TRACK_ACTION_EVENT,
  PIP_TRACK_QUERY_EVENT,
  PIP_TRACK_STATE_EVENT,
} from "../shared/events.js";
import { lucide } from "./constants.js";
import { PIP_PLAYER_STYLES } from "./pip-player-styles.js";
import { createSubtitleSettings } from "./pip-subtitle-settings.js";

const SEEK_SECONDS = 5;
const SEEK_ARROW = "M5 7a9 9 0 1 1-2 7M5 2v5h5";
const SEEK_NUMBER = `<text x="12" y="16.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui, sans-serif" font-size="12" font-weight="700">${SEEK_SECONDS}</text>`;
const PLAY = lucide('<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>');
const PAUSE = lucide('<path d="M9 5v14m6-14v14" stroke-width="3"/>');
const SPEAKER = '<path d="M11 5 6 9H3v6h3l5 4z"/>';
const VOLUME = lucide(SPEAKER + '<path d="M15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>');
const MUTED = lucide(SPEAKER + '<path d="m16 10 5 5m0-5-5 5"/>');
const SUBTITLES = lucide(
  '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 11h3m4 0h3m-10 4h6m4 0h.01"/>',
);

function createButton(doc, className) {
  const button = doc.createElement("button");
  button.className = `pip-button ${className}`;
  button.type = "button";
  return button;
}

function setButton(button, icon, label) {
  if (button.title === label) return;
  button.innerHTML = icon;
  button.title = label;
  button.setAttribute("aria-label", label);
}

function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(whole / 60);
  const tail = String(whole % 60).padStart(2, "0");
  if (minutes < 60) return `${minutes}:${tail}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${tail}`;
}

export function createPipPlayer(pipWindow, video, signal, { allowSeeking }) {
  const doc = pipWindow.document;
  const sheet = new pipWindow.CSSStyleSheet();
  sheet.replaceSync(PIP_PLAYER_STYLES);
  doc.adoptedStyleSheets = [sheet];

  const controls = doc.createElement("div");
  controls.className = "pip-controls";
  const timeline = doc.createElement("input");
  timeline.className = "pip-timeline";
  timeline.type = "range";
  timeline.step = "any";
  timeline.setAttribute("aria-label", allowSeeking ? "Seek" : "Playback progress");
  if (!allowSeeking) timeline.title = "Use the Netflix player to seek";
  const row = doc.createElement("div");
  row.className = "pip-controls-row";
  const elapsed = doc.createElement("span");
  elapsed.className = "pip-time";
  const play = createButton(doc, "pip-play");
  const mute = createButton(doc, "pip-mute");
  const subtitles = createButton(doc, "pip-subtitles");
  setButton(subtitles, SUBTITLES, "Subtitle appearance");
  const subtitleSettings = createSubtitleSettings(doc, subtitles, signal);
  const transportButton = (name, icon, label) => {
    const button = createButton(doc, name);
    setButton(button, lucide(icon), label);
    return button;
  };
  const previous = transportButton(
    "pip-previous",
    '<path d="M5 5v14m14-14L8 12l11 7z"/>',
    "Previous track",
  );
  const next = transportButton("pip-next", '<path d="M19 5v14M5 5l11 7-11 7z"/>', "Next track");
  const rewind = transportButton(
    "pip-rewind",
    `<path d="${SEEK_ARROW}"/>${SEEK_NUMBER}`,
    `Back ${SEEK_SECONDS} seconds`,
  );
  const forward = transportButton(
    "pip-forward",
    `<path d="${SEEK_ARROW}" transform="translate(24 0) scale(-1 1)"/>${SEEK_NUMBER}`,
    `Forward ${SEEK_SECONDS} seconds`,
  );
  for (const [button, action] of [
    [previous, "previoustrack"],
    [next, "nexttrack"],
  ]) {
    button.hidden = true;
    window.addEventListener(
      PIP_TRACK_STATE_EVENT,
      ({ detail }) => {
        button.hidden = detail?.[action] !== true;
      },
      { signal },
    );
    button.addEventListener(
      "click",
      () => {
        window.dispatchEvent(
          new CustomEvent(PIP_TRACK_ACTION_EVENT, {
            detail: { action, videoId: video.dataset.imdCaptureId },
          }),
        );
      },
      { signal },
    );
  }
  window.dispatchEvent(new CustomEvent(PIP_TRACK_QUERY_EVENT));
  row.append(previous, rewind, play, forward, next, mute, subtitles, elapsed);
  controls.append(timeline, row);

  const syncPlayback = () => {
    const paused = video.paused || video.ended;
    doc.body.dataset.paused = String(paused);
    setButton(play, paused ? PLAY : PAUSE, paused ? "Play" : "Pause");
    const muted = video.muted || video.volume === 0;
    setButton(mute, muted ? MUTED : VOLUME, muted ? "Unmute" : "Mute");
  };
  const syncTimeline = () => {
    const { seekable, duration, currentTime } = video;
    const start = seekable.length ? seekable.start(0) : 0;
    const end = seekable.length ? seekable.end(seekable.length - 1) : 0;
    timeline.disabled = !allowSeeking || end <= start;
    rewind.disabled = timeline.disabled || currentTime <= start;
    forward.disabled = timeline.disabled || currentTime >= end;
    timeline.min = String(start);
    timeline.max = String(end);
    timeline.value = String(currentTime);
    const fill = end > start ? ((timeline.valueAsNumber - start) / (end - start)) * 100 : 0;
    timeline.style.setProperty("--played", `${fill}%`);
    const position = formatTime(currentTime);
    timeline.setAttribute("aria-valuetext", position);
    let time = position;
    if (Number.isFinite(duration)) time += ` / ${formatTime(duration)}`;
    else if (duration === Infinity) time = "Live";
    if (elapsed.textContent !== time) elapsed.textContent = time;
  };
  const togglePlayback = () => {
    if (video.paused || video.ended) video.play().catch(syncPlayback);
    else video.pause();
  };
  play.addEventListener("click", togglePlayback, { signal });
  video.addEventListener("click", togglePlayback, { signal });
  mute.addEventListener(
    "click",
    () => {
      if (video.volume === 0) {
        video.volume = 1;
        video.muted = false;
      } else {
        video.muted = !video.muted;
      }
    },
    { signal },
  );
  if (allowSeeking) {
    const skip = (seconds) => {
      const ranges = video.seekable;
      if (!ranges.length) return;
      const target = video.currentTime + seconds;
      // Cross gaps in the requested direction, including on a moving live timeline.
      for (let i = 0; i < ranges.length; i++) {
        if (target < ranges.start(i)) {
          video.currentTime = seconds > 0 || !i ? ranges.start(i) : ranges.end(i - 1);
          return;
        }
        if (target <= ranges.end(i)) {
          video.currentTime = target;
          return;
        }
      }
      video.currentTime = ranges.end(ranges.length - 1);
    };
    rewind.addEventListener("click", () => skip(-SEEK_SECONDS), { signal });
    forward.addEventListener("click", () => skip(SEEK_SECONDS), { signal });
    pipWindow.addEventListener(
      "keydown",
      (event) => {
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          timeline.disabled ||
          subtitleSettings.menu.matches(":popover-open") ||
          (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
        )
          return;
        event.preventDefault();
        skip(event.key === "ArrowLeft" ? -SEEK_SECONDS : SEEK_SECONDS);
      },
      { signal },
    );
    timeline.addEventListener(
      "input",
      () => {
        if (!timeline.disabled) video.currentTime = timeline.valueAsNumber;
      },
      { signal },
    );
  }
  for (const event of ["play", "pause", "ended", "volumechange"]) {
    video.addEventListener(event, syncPlayback, { signal });
  }
  for (const event of ["timeupdate", "durationchange", "loadedmetadata", "progress", "emptied"]) {
    video.addEventListener(event, syncTimeline, { signal });
  }
  syncPlayback();
  syncTimeline();
  return { elements: [controls, subtitleSettings.menu], updateSubtitles: subtitleSettings.update };
}
