export function findVideoByCaptureId(videoId) {
  if (!videoId) return null;
  const selector = `video[data-imd-capture-id="${CSS.escape(videoId)}"]`;
  return (
    document.querySelector(selector) ??
    window.documentPictureInPicture?.window?.document.querySelector(selector) ??
    null
  );
}
