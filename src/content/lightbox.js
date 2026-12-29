import { lightboxOpen, mediaControls, setLightboxOpen } from "./state.js";
import { hideActionGroup } from "./action-ui.js";
import { DOWNLOAD_ICON, PREVIEW_ICON, CROP_ICON, COPY_ICON } from "./constants.js";
import { showToast } from "./toast.js";
import { downloadMedia, previewMedia } from "./media-download.js";
import { resolveHighestResolutionImageUrl } from "./image-resolution.js";
import { createLightboxCropController } from "./crop-overlay.js";
import { repositionOpenControls } from "./action-visibility.js";
import { copyBlobToClipboard, copyFrameToClipboard, copyImageToClipboard } from "./clipboard.js";
import { fetchImageBlob } from "./media-fetch.js";
import { readBlobAsDataUrl } from "../shared/utils.js";
import { createSizeBadge, positionSizeBadge, setSizeBadgeHover } from "./size-badge.js";
import { getImageFormatLabel, loadImageViaBackground } from "./lightbox-source.js";
import { isSameOriginUrl, isSandboxedDocument } from "./page-context.js";

/**
 * Open a full-size lightbox overlay for an image (or a captured video frame).
 * `url` is the display URL (data: URLs render reliably on every page).
 * `downloadUrl` is the original media URL used for downloads/previews.
 */
export async function openLightbox(media, url, downloadUrl, options = {}) {
  const revokeUnusedDownloadUrl = () => {
    if (options.revokeDownloadUrl && downloadUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(downloadUrl);
    }
  };
  if (media.tagName !== "IMG" && !url) {
    revokeUnusedDownloadUrl();
    return false;
  }
  if (lightboxOpen) {
    revokeUnusedDownloadUrl();
    return false;
  }

  // Reserve the lightbox before resolving a remote image URL. Without this,
  // repeated clicks can create multiple full-page overlays; closing one then
  // leaves an invisible overlay intercepting every page interaction.
  setLightboxOpen(true);
  mediaControls.forEach(hideActionGroup);
  let overlay = null;
  let actions = null;
  let cleanup = null;
  try {
    const resolvedUrl = url || (await resolveHighestResolutionImageUrl(media));
    if (!resolvedUrl) {
      setLightboxOpen(false);
      revokeUnusedDownloadUrl();
      return false;
    }
    const mediaUrl = downloadUrl || resolvedUrl;

    document.querySelectorAll(".imd-lightbox-btn").forEach((btn) => {
      btn.hidden = true;
    });

    overlay = document.createElement("div");
    overlay.className = "imd-lightbox-overlay";

    const container = document.createElement("div");
    container.className = "imd-lightbox-container";

    const stage = document.createElement("div");
    stage.className = "imd-lightbox-stage";

    const img = document.createElement("img");
    img.className = "imd-lightbox-image";
    img.alt = media.alt || "";
    img.decoding = "async";
    const sandboxedDocument = isSandboxedDocument();
    let corsClean = /^(?:data|blob):/i.test(resolvedUrl);
    let loadedMeta = null;
    let fallbackAttempted = false;

    const failLightboxImage = (error) => {
      if (error) console.warn("[Media Downloader] Lightbox image failed:", error);
      showToast("Image could not be loaded.");
      close();
    };

    const loadBackgroundFallback = () => {
      if (fallbackAttempted) {
        failLightboxImage();
        return;
      }
      fallbackAttempted = true;
      loadImageViaBackground(resolvedUrl)
        .then((source) => {
          loadedMeta = { contentType: source.contentType, size: source.size };
          corsClean = true;
          img.src = source.src;
        })
        .catch(failLightboxImage);
    };

    img.addEventListener("error", () => {
      if (fallbackAttempted || !/^https?:\/\//i.test(resolvedUrl)) {
        failLightboxImage();
        return;
      }
      loadBackgroundFallback();
    });

    // Sandboxed documents have an opaque origin, so direct image requests are
    // rejected by hotlink/CDN checks and CORS-enabled loads report errors.
    // Fetch those bytes through the worker's referrer rewrite instead.
    if (sandboxedDocument && /^https?:\/\//i.test(resolvedUrl)) {
      loadBackgroundFallback();
    } else {
      img.src = resolvedUrl;
    }

    stage.appendChild(img);
    container.appendChild(stage);
    overlay.appendChild(container);

    actions = document.createElement("div");
    actions.className = "imd-lightbox-actions";
    actions.innerHTML = `
      <div class="imd-lightbox-actions-row">
        <button type="button" class="imd-action-btn imd-down-btn" title="Download Image" aria-label="Download Image">${DOWNLOAD_ICON}</button>
        <button type="button" class="imd-action-btn imd-preview-btn" title="Preview image" aria-label="Preview image">${PREVIEW_ICON}</button>
        <button type="button" class="imd-action-btn imd-copy-btn" title="Copy image to clipboard" aria-label="Copy image to clipboard">${COPY_ICON}</button>
        <button type="button" class="imd-action-btn imd-crop-btn" title="Toggle crop" aria-label="Toggle crop">${CROP_ICON}</button>
      </div>
    `;
    // Same badge as the hover size label, placed at the image's bottom-left.
    const infoEl = createSizeBadge("", "imd-lightbox-size");
    infoEl.hidden = true;
    const positionInfoBadge = () => positionSizeBadge(infoEl, img.getBoundingClientRect());
    img.addEventListener("mouseenter", () => setSizeBadgeHover(infoEl, true));
    img.addEventListener("mouseleave", () => setSizeBadgeHover(infoEl, false));
    const infoObserver = new ResizeObserver(positionInfoBadge);
    infoObserver.observe(img);
    let infoText = "";
    const setInfo = (text) => {
      infoText = text;
      infoEl.textContent = text;
      infoEl.hidden = false;
      positionInfoBadge();
      crop?.refreshInfo();
    };
    const infoAbort = new AbortController();
    img.addEventListener(
      "load",
      () => {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const format = getImageFormatLabel({
          url: resolvedUrl,
          contentType: loadedMeta?.contentType || "",
        });
        let text = `${w} × ${h} · ${format}`;
        if (loadedMeta?.size) {
          text += ` · ${(loadedMeta.size / (1024 * 1024)).toFixed(1)} MB`;
        }
        setInfo(text);
        // Only probe same-origin URLs from normal pages: cross-origin HEAD
        // requests fail CORS on most CDNs and only add console noise.
        if (
          !loadedMeta &&
          !sandboxedDocument &&
          /^https?:/i.test(resolvedUrl) &&
          isSameOriginUrl(resolvedUrl)
        ) {
          fetch(resolvedUrl, { method: "HEAD", signal: infoAbort.signal })
            .then((res) => {
              const label = getImageFormatLabel({
                url: resolvedUrl,
                contentType: res.headers.get("Content-Type") || "",
              });
              let info = `${w} × ${h} · ${label}`;
              const len = res.headers.get("Content-Length");
              if (len) {
                info += ` · ${(Number(len) / (1024 * 1024)).toFixed(1)} MB`;
              }
              setInfo(info);
            })
            .catch(() => {});
        }
        startCrop?.();
      },
      { once: true },
    );
    actions.querySelector(".imd-down-btn").addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (crop?.hasSelection()) {
        crop.save();
        return;
      }
      e.currentTarget.disabled = true;
      // Captured video frames open the lightbox with the source <video> element;
      // pass the lightbox <img> so downloadMedia saves the frame image instead
      // of starting a blob video download.
      const downloadTarget = media.tagName === "IMG" ? media : img;
      const downloadPromise = downloadMedia(downloadTarget, mediaUrl);
      // Do not keep a full-page overlay mounted while Chrome accepts the
      // download. Owned blob URLs remain valid for the cleanup grace period.
      close();
      try {
        await downloadPromise;
      } catch (error) {
        console.warn("[Media Downloader] Download could not be started:", error);
        showToast(error?.message || "Download failed.");
      }
    });
    actions.querySelector(".imd-preview-btn").addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const previewBtn = e.currentTarget;
      previewBtn.disabled = true;
      try {
        let previewPromise;
        if (crop.hasSelection()) {
          const { blob } = await crop.exportImage();
          const dataUrl = await readBlobAsDataUrl(blob);
          previewPromise = previewMedia(img, dataUrl);
        } else {
          previewPromise = previewMedia(img, mediaUrl);
        }
        close();
        await previewPromise;
      } catch (error) {
        previewBtn.disabled = false;
        console.warn("[Media Downloader] Image preview failed:", error);
        showToast(error?.message || "Preview failed.");
      }
    });
    const copyBtn = actions.querySelector(".imd-copy-btn");
    copyBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const restoreLabel = copyBtn.title;
      copyBtn.disabled = true;
      try {
        let copiedType;
        const hasCrop = crop.hasSelection();
        if (media.tagName === "VIDEO") {
          ({ copiedType } = await copyFrameToClipboard(async () =>
            hasCrop ? (await crop.exportImage()).blob : fetchImageBlob(mediaUrl),
          ));
        } else if (hasCrop) {
          const cropBlobPromise = crop.exportImage().then(({ blob }) => blob);
          copiedType = await copyBlobToClipboard(cropBlobPromise);
        } else {
          ({ copiedType } = await copyImageToClipboard(img, mediaUrl));
        }
        copyBtn.title = "Copied!";
        copyBtn.setAttribute("aria-label", copyBtn.title);
        showToast(`Copied to clipboard (${copiedType || "png"}).`);
      } catch (error) {
        console.warn("[Media Downloader] Lightbox copy failed:", error);
        copyBtn.title = "Copy failed";
        copyBtn.setAttribute("aria-label", copyBtn.title);
        showToast("Copy to clipboard failed.");
      } finally {
        setTimeout(() => {
          copyBtn.title = restoreLabel;
          copyBtn.setAttribute("aria-label", restoreLabel);
          copyBtn.disabled = false;
        }, 1500);
      }
    });
    const anchor = document.getElementById("MediaViewer")?.open
      ? document.getElementById("MediaViewer")
      : document.body;
    overlay.appendChild(infoEl);
    anchor.appendChild(overlay);
    anchor.appendChild(actions);

    requestAnimationFrame(() => {
      overlay.classList.add("imd-lightbox-open");
    });

    overlay.addEventListener("scroll", repositionOpenControls, {
      passive: true,
    });
    overlay.addEventListener("scroll", positionInfoBadge, { passive: true });
    window.addEventListener("resize", positionInfoBadge);

    const escHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    };
    document.addEventListener("keydown", escHandler, true);

    // ---------------------------------------------------------------------
    // Crop
    // ---------------------------------------------------------------------
    const cropBtn = actions.querySelector(".imd-crop-btn");
    let startCrop;
    const crop = createLightboxCropController({
      stage,
      img,
      cropBtn,
      infoEl,
      getBaseInfo: () => infoText,
      exitZoom: () => {
        if (lightboxZoomed) {
          lightboxZoomed = false;
          lightboxZoomLevel = 1;
          applyZoom();
        }
      },
      toggleZoom,
      resolvedUrl,
      mediaUrl,
      isCorsClean: () => corsClean,
      close,
    });
    startCrop = crop.start;

    let closed = false;
    cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        crop.cancel();
      } catch (error) {
        console.warn("[Media Downloader] Crop cleanup failed:", error);
      }
      infoAbort.abort();
      infoObserver.disconnect();
      document.removeEventListener("keydown", escHandler, true);
      overlay.removeEventListener("scroll", repositionOpenControls);
      overlay.removeEventListener("scroll", positionInfoBadge);
      window.removeEventListener("resize", positionInfoBadge);
      const activeElement = document.activeElement;
      if (actions.contains(activeElement)) activeElement.blur();
      overlay.remove();
      actions.remove();
      setLightboxOpen(false);
      if (options.revokeDownloadUrl && mediaUrl.startsWith("blob:")) {
        setTimeout(() => URL.revokeObjectURL(mediaUrl), 60_000);
      }
      document.querySelectorAll(".imd-lightbox-btn").forEach((btn) => {
        btn.hidden = false;
      });
      lightboxZoomed = false;
      lightboxZoomLevel = 1;
    };

    function close() {
      cleanup();
    }

    let lightboxZoomed = false;
    let lightboxZoomLevel = 1;
    overlay.addEventListener("click", (e) => {
      if (e.target !== overlay) return;
      if (
        overlay.scrollWidth > overlay.clientWidth ||
        overlay.scrollHeight > overlay.clientHeight
      ) {
        const rect = overlay.getBoundingClientRect();
        const sw = overlay.offsetWidth - overlay.clientWidth;
        const sh = overlay.offsetHeight - overlay.clientHeight;
        if (e.clientX > rect.right - sw || e.clientY > rect.bottom - sh) return;
      }
      close();
    });

    function getZoomOrigin(e) {
      const rect = img.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      return { x, y };
    }

    function applyZoom(origin) {
      if (lightboxZoomed) {
        const scale = lightboxZoomLevel;
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;

        const displayW = Math.round(nw * scale);
        const displayH = Math.round(nh * scale);

        img.style.width = displayW + "px";
        img.style.height = displayH + "px";
        container.style.width = "";
        container.style.height = "";

        container.classList.add("imd-lightbox-fullwidth");

        if (origin) {
          overlay.scrollLeft = 0;
          overlay.scrollTop = 0;
          void overlay.offsetHeight;

          const imgX = (origin.x / 100) * nw;
          const imgY = (origin.y / 100) * nh;

          overlay.scrollLeft = Math.max(0, Math.round(imgX * scale - overlay.clientWidth / 2));
          overlay.scrollTop = Math.max(0, Math.round(imgY * scale - overlay.clientHeight / 2));
        }
      } else {
        img.style.width = "";
        img.style.height = "";
        container.style.width = "";
        container.style.height = "";

        container.classList.remove("imd-lightbox-fullwidth");
      }
      positionInfoBadge();
    }

    function toggleZoom(e) {
      if (lightboxZoomed) {
        lightboxZoomed = false;
        lightboxZoomLevel = 1;
        applyZoom();
        if (crop.isActive()) crop.showOverlay();
      } else {
        lightboxZoomed = true;
        lightboxZoomLevel = 1;
        applyZoom(getZoomOrigin(e));
        if (crop.isActive()) crop.hideOverlay();
      }
    }

    img.addEventListener("click", toggleZoom);

    overlay.addEventListener(
      "wheel",
      (e) => {
        if (e.target.closest(".imd-lightbox-actions")) return;

        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY > 0 ? 1 / 1.15 : 1.15;
          lightboxZoomLevel = Math.min(Math.max(lightboxZoomLevel * delta, 1), 10);
          if (lightboxZoomLevel <= 1.001) {
            // Wheeled all the way back out: leave the zoomed state.
            if (lightboxZoomed) {
              lightboxZoomed = false;
              lightboxZoomLevel = 1;
              applyZoom();
              if (crop.isActive()) crop.showOverlay();
            }
            return;
          }
          if (!lightboxZoomed) {
            lightboxZoomed = true;
            lightboxZoomLevel = 1;
          }
          applyZoom(e.deltaY < 0 ? getZoomOrigin(e) : null);
          if (crop.isActive()) crop.hideOverlay();
        }
      },
      { passive: false },
    );
    return true;
  } catch (error) {
    cleanup?.();
    overlay?.remove();
    actions?.remove();
    setLightboxOpen(false);
    revokeUnusedDownloadUrl();
    console.warn("[Media Downloader] Lightbox could not be opened:", error);
    showToast("Image could not be opened.");
    return false;
  }
}
