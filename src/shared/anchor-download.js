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

/**
 * Save a Blob via the File System Access API (`showSaveFilePicker`) when
 * available. Unlike `<a download>`, `suggestedName` never gets a `(1)` suffix
 * when a file with the same name already exists (the OS prompts to replace it),
 * and `id` remembers the last chosen folder across saves.
 *
 * Returns `"saved"`, `"canceled"`, or `"unsupported"` (caller falls back to
 * `<a download>`).
 */
export async function trySaveBlobWithPicker(blob, filename) {
  if (typeof globalThis.showSaveFilePicker !== "function") return "unsupported";
  let handle;
  try {
    handle = await globalThis.showSaveFilePicker({
      id: "imd-save",
      suggestedName: typeof filename === "string" && filename ? filename : undefined,
    });
  } catch (error) {
    if (error?.name === "AbortError") return "canceled";
    return "unsupported";
  }
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
  return "saved";
}
