/** Trigger a browser download through a temporary `<a download>` element. */
export function triggerAnchorDownload(href, filename) {
  if (typeof href !== "string" || !href) {
    throw new TypeError("Download URL must be a non-empty string.");
  }
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = typeof filename === "string" ? filename : "";
  anchor.style.display = "none";
  (document.body || document.documentElement).appendChild(anchor);
  anchor.click();
  anchor.remove();
}
