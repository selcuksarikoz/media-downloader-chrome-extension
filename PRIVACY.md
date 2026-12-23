# Privacy Policy for Media Downloader

**Last updated:** December 23, 2026

Media Downloader ("the Extension") is a browser extension that adds local download, trim, frame-capture, lightbox, copy, and Picture-in-Picture controls for images and videos on web pages. Your privacy is important to us. This Privacy Policy explains what data the Extension accesses, how it is processed, and how it is stored.

## 1. Summary

- **No personal data collection:** Media Downloader does **not** collect, log, sell, transfer, or share any personal information, browsing history, page content, or downloaded media with the developer or any third party.
- **100% local processing:** All media detection, frame capture, image cropping, video muxing, and video trimming happen entirely locally inside your browser.
- **No analytics or tracking:** The Extension contains no analytics, telemetry, advertising, or third-party tracking scripts.

## 2. Data Stored Locally

Media Downloader stores data only within your browser's built-in storage APIs:

- **User Preferences (`chrome.storage.sync`):** Your extension settings—such as button position, minimum media size, frame capture format (JPG/PNG/WebP), download subfolder, Save As dialog preference, context-menu mode, Auto-PiP toggle, pop-up blocker toggle, and your domain blacklist—are stored locally in Chrome and synced across your signed-in Chrome profiles if Chrome Sync is enabled.
- **Temporary Media Job Data (`chrome.storage.session` and IndexedDB / `unlimitedStorage`):** When downloading or trimming Blob or MediaSource videos, media segments may be temporarily buffered in local browser storage so processing can finish reliably. This temporary data never leaves your device and is automatically deleted once the download or trim completes or is canceled.

## 3. Permissions and How They Are Used

Media Downloader requests only the permissions required for its features:

- **`<all_urls>`, `activeTab`, `scripting`, `webNavigation`:** Inspects media elements (`<img>`, `<video>`) on the web pages you visit in order to display hover or right-click controls, detect playable media sources, and support Auto-PiP. Page content and URLs are processed strictly in memory on your device and are never transmitted to any external server.
- **`downloads`:** Saves images, videos, cropped images, and trimmed clips directly to your device when you trigger a download action.
- **`clipboardWrite`:** Copies an image or captured video frame to your clipboard only when you explicitly click the Copy button.
- **`offscreen`:** Runs a bundled local WebAssembly FFmpeg worker inside an offscreen document to mux or trim video streams on your device without uploading media to any server.
- **`declarativeNetRequestWithHostAccess`:** Applies temporary request headers (such as Referer/Origin) only when fetching a media file you explicitly requested to download or trim from a site that requires them.
- **`storage` and `unlimitedStorage`:** Persists your settings and temporarily buffers large video segments during local recording, muxing, or trimming.

## 4. Third-Party Services and Data Sharing

Media Downloader does **not** send any data to developer-operated servers or third-party analytics/advertising services. When you click Download, Preview, or Trim on a media item, your browser fetches that media directly from the website or CDN that hosts it, just as normal browsing does.

## 5. Chrome Web Store User Data Policy Compliance

The use of information received from browser APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/privacy/), including the Limited Use requirements.

## 6. Children's Privacy

Media Downloader does not knowingly collect any personal information from anyone, including children under the age of 13.

## 7. Changes to This Privacy Policy

We may update this Privacy Policy if the Extension's features or permissions change. Any updates will be posted on this page with an updated "Last updated" date.

## 8. Contact

If you have any questions about this Privacy Policy or the Extension's data practices, please open an issue on the project's GitHub repository:

- GitHub: <https://github.com/selcuksarikoz/media-downloader-chrome-extension/issues>
