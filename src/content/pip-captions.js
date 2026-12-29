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
  return Array.from(video.textTracks ?? []).some(
    ({ kind, mode }) => mode === "showing" && (kind === "subtitles" || kind === "captions"),
  );
}

export function mirrorNetflixCaptions(root, overlay) {
  const update = () => {
    const text = Array.from(root.querySelectorAll(NETFLIX_CAPTION_SELECTOR))
      .filter((node) => node.checkVisibility({ visibilityProperty: true }))
      .map((node) => node.innerText.trim())
      .filter(Boolean)
      .join("\n");
    if (overlay.textContent !== text) overlay.textContent = text;
  };
  const observer = new MutationObserver(update);
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  update();
  return () => observer.disconnect();
}
