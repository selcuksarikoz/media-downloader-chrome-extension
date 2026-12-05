/**
 * Shared declarativeNetRequest header-rule plumbing.
 *
 * Both the hotlink fallback and the CORS-bypass fetch need a short-lived rule
 * that rewrites headers for exactly one media URL. Keeping the rule-id
 * allocator and the add/remove lifecycle here prevents two concurrent fetches
 * from colliding on an id.
 */

const FIRST_RULE_ID = 100000;
let nextRuleId = FIRST_RULE_ID;

export function getDnr() {
  const dnr = globalThis.chrome?.declarativeNetRequest;
  return typeof dnr?.updateDynamicRules === "function" ? dnr : null;
}

export function requireDnr() {
  const dnr = getDnr();
  if (!dnr) throw new Error("Header rewriting is unavailable.");
  return dnr;
}

/**
 * `urlFilter` for one URL. `|` anchors a match, so a URL that itself contains
 * one cannot be anchored and falls back to a plain substring match.
 */
export function toUrlFilter(url) {
  const escaped = url.replace(/\\/g, "\\\\");
  return escaped.includes("|") ? escaped : `|${escaped}|`;
}

function buildRule(id, { url, requestHeaders, responseHeaders, initiatorDomains }) {
  const action = { type: "modifyHeaders" };
  if (requestHeaders?.length) action.requestHeaders = requestHeaders;
  if (responseHeaders?.length) action.responseHeaders = responseHeaders;
  const condition = { urlFilter: toUrlFilter(url), resourceTypes: ["xmlhttprequest"] };
  if (initiatorDomains?.length) condition.initiatorDomains = initiatorDomains;
  return { id, priority: 1, action, condition };
}

async function addRule(dnr, rule) {
  await dnr.updateDynamicRules({ removeRuleIds: [rule.id], addRules: [rule] });
}

async function removeRule(dnr, id) {
  await dnr.updateDynamicRules({ removeRuleIds: [id] });
}

/**
 * Dynamic rules outlive a suspended service worker. Drop rules from a previous
 * session before allocating new ids, so a page that disappeared mid-fetch
 * cannot leave a stale CORS/referer rewrite behind.
 */
export async function clearStaleHeaderRules() {
  const dnr = getDnr();
  if (!dnr || typeof dnr.getDynamicRules !== "function") return;
  try {
    const rules = await dnr.getDynamicRules();
    const stale = rules.filter((rule) => rule.id >= FIRST_RULE_ID).map((rule) => rule.id);
    if (stale.length) await dnr.updateDynamicRules({ removeRuleIds: stale });
  } catch {}
}

/** Run `task` while a header rewrite applies to exactly `url`, then clean up. */
export async function withHeaderRule(spec, task) {
  const dnr = requireDnr();
  const id = nextRuleId++;
  await addRule(dnr, buildRule(id, spec));
  try {
    return await task();
  } finally {
    await removeRule(dnr, id).catch(() => {});
  }
}

/**
 * Add a rule that stays active until `release()` is called. Used when a page
 * fetch must be prepared by the worker first; the TTL is a safety net for a
 * page that disappears before it can release the rule.
 */
export async function addDynamicHeaderRule(spec, ttlMs = 30000) {
  const dnr = requireDnr();
  const id = nextRuleId++;
  await addRule(dnr, buildRule(id, spec));
  let timer;
  let released = false;
  const release = () => {
    if (released) return Promise.resolve();
    released = true;
    clearTimeout(timer);
    return removeRule(dnr, id).catch(() => {});
  };
  timer = setTimeout(release, ttlMs);
  return { release };
}
