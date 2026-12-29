/** True when the document has an opaque (CSP-sandboxed) origin. */
export function isSandboxedDocument() {
  try {
    if (String(globalThis.origin) === "null") return true;
  } catch {}
  try {
    void globalThis.localStorage;
    return false;
  } catch {
    return true;
  }
}

/** True when a URL belongs to the same origin as the document. */
export function isSameOriginUrl(url) {
  try {
    return new URL(url).origin === globalThis.location.origin;
  } catch {
    return false;
  }
}

export function isNetflixPage(doc) {
  const { hostname } = doc.location;
  return hostname === "netflix.com" || hostname.endsWith(".netflix.com");
}
