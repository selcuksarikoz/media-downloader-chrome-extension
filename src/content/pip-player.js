import { lucide } from "./constants.js";
import { PIP_PLAYER_STYLES } from "./pip-player-styles.js";
import { createSubtitleSettings } from "./pip-subtitle-settings.js";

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
  row.append(play, elapsed, mute, subtitles);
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
