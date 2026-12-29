import { captureVideoFrame } from "./capture-core.js";
import { openLightbox } from "./lightbox.js";
import { extensionActive, lightboxOpen, pendingFrameCaptures } from "./state.js";
import { showToast } from "./toast.js";

export async function showCurrentVideoFrame(video) {
  if (lightboxOpen || pendingFrameCaptures.has(video)) return false;
  pendingFrameCaptures.add(video);
  try {
    const { blobUrl, dataUrl } = await captureVideoFrame(video);
    if (!extensionActive || !video.isConnected) {
      URL.revokeObjectURL(blobUrl);
      return false;
    }
    const opened = await openLightbox(video, dataUrl, blobUrl, { revokeDownloadUrl: true });
    if (opened) showToast("Frame captured.");
    return opened;
  } finally {
    pendingFrameCaptures.delete(video);
  }
}
