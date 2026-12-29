const NETFLIX_CAPTION_SELECTOR = ".player-timedtext-text-container";

export function getNetflixCaptionRoot(video) {
  const { hostname, pathname } = video.ownerDocument.location;
  if (
    (hostname !== "netflix.com" && !hostname.endsWith(".netflix.com")) ||
    !pathname.startsWith("/watch/")
  ) {
    return null;
  }
  return video.closest(".watch-video") ?? video.closest(".VideoContainer") ?? video.parentElement;
}

export function hasShowingTextTrack(video) {
  return Array.from(video.textTracks ?? []).some(isShowingTextTrack);
}

function isShowingTextTrack({ kind, mode }) {
  return mode === "showing" && (kind === "subtitles" || kind === "captions");
}

function readNetflixCaptions(root) {
  return Array.from(root.querySelectorAll(NETFLIX_CAPTION_SELECTOR))
    .filter((node) => node.checkVisibility({ visibilityProperty: true }))
    .map((node) => node.innerText.trim())
    .filter(Boolean)
    .join("\n");
}

export function mirrorPipCaptions(video, root, overlay, signal) {
  const { textTracks } = video;
  const doc = overlay.ownerDocument;
  let netflixText = "";
  const updateTextTracks = () => {
    if (netflixText) return;
    const cues = Array.from(textTracks)
      .filter(isShowingTextTrack)
      .flatMap((track) => Array.from(track.activeCues ?? []));
    const fragment = doc.createDocumentFragment();
    cues.forEach((cue, index) => {
      if (index) fragment.append(doc.createElement("br"));
      fragment.append(cue.getCueAsHTML?.() ?? cue.text ?? "");
    });
    overlay.replaceChildren(fragment);
  };

  for (const track of textTracks) track.addEventListener("cuechange", updateTextTracks, { signal });
  textTracks.addEventListener("change", updateTextTracks, { signal });
  textTracks.addEventListener(
    "addtrack",
    ({ track }) => {
      track.addEventListener("cuechange", updateTextTracks, { signal });
      updateTextTracks();
    },
    { signal },
  );
  textTracks.addEventListener(
    "removetrack",
    ({ track }) => {
      track.removeEventListener("cuechange", updateTextTracks);
      updateTextTracks();
    },
    { signal },
  );

  if (root) {
    const updateNetflix = () => {
      const text = readNetflixCaptions(root);
      if (text === netflixText) return;
      netflixText = text;
      if (text) overlay.textContent = text;
      else updateTextTracks();
    };
    const observer = new MutationObserver(updateNetflix);
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
    });
    signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    updateNetflix();
  }
  updateTextTracks();
}
