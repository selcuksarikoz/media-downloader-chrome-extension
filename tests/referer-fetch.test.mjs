import assert from "node:assert/strict";
import test from "node:test";

let rules = [];
let removedIds = [];
let lastInit = null;
let blob = { type: "image/png" };

globalThis.chrome = {
  declarativeNetRequest: {
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      removedIds.push(...removeRuleIds);
      rules.push(...addRules);
    },
  },
};

globalThis.fetch = async (url, init) => {
  lastInit = init;
  return {
    ok: true,
    status: 200,
    headers: { get: () => "image/png" },
    blob: async () => blob,
  };
};

const { fetchMediaWithReferrer } = await import("../src/background/hotlink-download.js");

test("worker media fetch rewrites headers to a same-origin browser request", async () => {
  rules = [];
  removedIds = [];
  const url = "https://cdn.test/panda/image.png?s=token";
  const result = await fetchMediaWithReferrer(url);

  assert.equal(result, blob);
  assert.equal(rules.length, 1, "one temporary rule is installed");
  assert.equal(rules[0].condition.urlFilter, `|${url}|`);
  const headers = Object.fromEntries(
    rules[0].action.requestHeaders.map(({ header, operation, value }) => [
      header,
      operation === "set" ? value : operation,
    ]),
  );
  assert.equal(headers.Referer, "https://cdn.test/");
  assert.equal(headers.Origin, "remove");
  assert.equal(headers["Sec-Fetch-Mode"], "remove");
  assert.ok(removedIds.includes(rules[0].id), "the rule is removed after the fetch");
  assert.equal(lastInit.credentials, "include");
  assert.equal(lastInit.cache, "no-store");
});
