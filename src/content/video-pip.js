import { documentPipRequest, documentPipSession } from "./state.js";
import { requestCaptionedPip } from "./document-pip.js";
import { showToast } from "./toast.js";

export async function togglePictureInPicture(video) {
  if (documentPipRequest) return;
  const nativeActive = document.pictureInPictureElement === video;
  const documentActive = documentPipSession?.video === video;
  try {
    if (nativeActive || documentActive) {
      if (documentActive) documentPipSession.close();
      else await document.exitPictureInPicture();
      showToast("Picture-in-Picture closed.");
      return;
    }

    try {
      const request = requestCaptionedPip(video);
      if (request) {
        await request;
        if (documentPipSession?.video === video) {
          showToast("Picture-in-Picture enabled.");
          return;
        }
      }
    } catch (error) {
      console.debug("[Media Downloader] Captioned PiP was not available:", error);
    }
    await video.requestPictureInPicture();
    showToast("Picture-in-Picture enabled.");
  } catch (error) {
    console.warn("[Media Downloader] Picture-in-Picture failed:", error);
    showToast(
      nativeActive || documentActive
        ? "Failed to close Picture-in-Picture."
        : "Picture-in-Picture is not available.",
    );
  }
}
