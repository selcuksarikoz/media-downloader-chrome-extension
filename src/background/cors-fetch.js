/**
 * Cross-origin image fetches that must run in the page context.
 *
 * A content-script `fetch()` uses the page's Origin and is therefore subject
 * to CORS. CDNs that serve the image to the browser but send no
 * Access-Control-Allow-Origin header make copy/crop fail outright; CDNs behind
 * a bot challenge additionally need the cookies the page already earned.
 *
 * The worker temporarily installs one dynamic rule for exactly that URL:
 * request headers make the call look like a same-origin browser image request,
 * response headers add the page's own origin to CORS so the browser releases
 * the bytes. The rule is released as soon as the page reports its fetch result
 * (or after a TTL, if the page is gone).
 */

import { addDynamicHeaderRule, requireDnr } from "./dnr-headers.js";

const RULE_TTL_MS = 30_000;
const activeRules = new Map();

function parseOrigins(url, pageOrigin) {
  let target;
  let initiator;
  try {
    target = new URL(url);
    initiator = new URL(pageOrigin);
  } catch {
    throw new TypeError("CORS fetch needs an absolute URL and page origin.");
  }
  if (!/^https?:$/.test(target.protocol) || !/^https?:$/.test(initiator.protocol)) {
    throw new TypeError("CORS fetch is only available for HTTP(S) pages and media.");
  }
  return { target, initiator };
}

/** Install the temporary CORS rule for one page-initiated fetch. */
export async function prepareCorsFetch(requestId, url, pageOrigin) {
  requireDnr();
  if (typeof requestId !== "string" || !requestId) {
    throw new TypeError("CORS fetch request id is required.");
  }
  const { target, initiator } = parseOrigins(url, pageOrigin);
  releaseCorsFetch(requestId);

  const requestHeaders = [
    { header: "Origin", operation: "remove" },
    { header: "Sec-Fetch-Site", operation: "remove" },
    { header: "Sec-Fetch-Mode", operation: "remove" },
    { header: "Sec-Fetch-Dest", operation: "remove" },
    { header: "Referer", operation: "set", value: `${target.origin}/` },
  ];
  const responseHeaders = [
    { header: "Access-Control-Allow-Origin", operation: "set", value: pageOrigin },
    { header: "Access-Control-Allow-Credentials", operation: "set", value: "true" },
  ];
  const { release } = await addDynamicHeaderRule(
    {
      url,
      requestHeaders,
      responseHeaders,
      initiatorDomains: [initiator.hostname],
    },
    RULE_TTL_MS,
  );
  activeRules.set(requestId, release);
}

/** Remove a rule installed by `prepareCorsFetch`. Safe to call twice. */
export function releaseCorsFetch(requestId) {
  const release = activeRules.get(requestId);
  if (!release) return Promise.resolve();
  activeRules.delete(requestId);
  return release();
}
