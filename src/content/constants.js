export { DEFAULT_BLACKLISTED_DOMAINS, DEFAULT_SETTINGS } from "../shared/settings.js";

export const ACTIVE_DOWNLOAD_STATES = new Set(["recording", "progress"]);

// Cross-world event and port names are owned by the shared module. Re-export
// them so existing content-script imports keep working.
export {
  FFMPEG_HOST_CHANNEL,
  BLOB_DOWNLOAD_EVENT,
  BLOB_TRIM_EVENT,
  BLOB_CONTROL_EVENT,
  BLOB_STATUS_EVENT,
  BLOB_DATA_EVENT,
  PAGE_MEDIA_DOWNLOAD_EVENT,
  BLOB_PERSIST_CHUNK_EVENT,
  BLOB_MUX_EVENT,
  BLOB_MUX_RESULT_EVENT,
  NAVIGATION_BLOCKED_EVENT,
  CAPTURE_BLOCK_EVENT,
  CAPTURE_UNBLOCK_EVENT,
  CAPTURE_FROM_MSE_EVENT,
  CAPTURE_FROM_MSE_RESULT_EVENT,
  BLOB_STORE_PORT_NAME,
  FETCH_MEDIA_PORT_NAME,
  AUTO_PIP_CONFIG_EVENT,
  POPUP_BLOCKER_CONFIG_EVENT,
  INSTAGRAM_IMAGE_CANDIDATES_EVENT,
  INSTAGRAM_IMAGE_CANDIDATES_REQUEST_EVENT,
  INSTAGRAM_POST_IMAGE_REQUEST_EVENT,
  INSTAGRAM_POST_IMAGE_RESULT_EVENT,
} from "../shared/events.js";

export const DOWNLOAD_NAVIGATION_WARNING =
  "You cannot leave or reload this page while a download is in progress. " +
  "Wait for it to finish or cancel the download.";

export const MIN_CROP_SIZE_PX = 24;

// Icons from Lucide (https://lucide.dev, ISC license), inlined so the content
// script ships no icon dependency. Stroke-based: colour comes from `color`.
export const lucide = (body) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const DOWNLOAD_ICON = lucide(
  '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
);

export const PREVIEW_ICON = lucide(
  '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
);

export const CAPTURE_ICON = lucide(
  '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
);

export const FRAME_STRIP_ICON = lucide(
  '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m6-14v14"/>',
);

export const PIP_ICON = lucide(
  '<path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4"/><rect width="10" height="7" x="12" y="13" rx="2"/>',
);

export const LIGHTBOX_ICON = lucide(
  '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
);

export const CROP_ICON = lucide(
  '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
);

export const TRIM_ICON = lucide(
  '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
);

export const SAVE_ICON = lucide(
  '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
);

export const STOP_ICON = lucide(
  '<rect width="14" height="14" x="5" y="5" rx="2" fill="currentColor"/>',
);

export const OPEN_LINK_ICON = lucide(
  '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
);

export const COPY_ICON = lucide(
  '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
);
