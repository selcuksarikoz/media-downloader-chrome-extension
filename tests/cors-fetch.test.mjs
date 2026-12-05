import assert from "node:assert/strict";
import test from "node:test";

let rules = [];
let removedIds = [];

globalThis.chrome = {
  declarativeNetRequest: {
    async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
      removedIds.push(...removeRuleIds);
      rules.push(...addRules);
    },
  },
};

const { prepareCorsFetch, releaseCorsFetch } = await import(
  "../src/background/cors-fetch.js"
);

test("CORS rule adds the page origin to the response and the CDN referer", async () => {
  rules = [];
  removedIds = [];
  const url = "https://cdn.test/img/abc";
  await prepareCorsFetch("req-1", url, "https://page.test");

  assert.equal(rules.length, 1);
  const rule = rules[0];
  assert.deepEqual(rule.condition.initiatorDomains, ["page.test"]);
  const response = Object.fromEntries(
    rule.action.responseHeaders.map(({ header, value }) => [header, value]),
  );
  assert.equal(response["Access-Control-Allow-Origin"], "https://page.test");
  assert.equal(response["Access-Control-Allow-Credentials"], "true");
  const request = Object.fromEntries(
    rule.action.requestHeaders.map(({ header, operation, value }) => [
      header,
      operation === "set" ? value : operation,
    ]),
  );
  assert.equal(request.Referer, "https://cdn.test/");
  assert.equal(request.Origin, "remove");

  await releaseCorsFetch("req-1");
  assert.ok(removedIds.includes(rule.id), "the rule is removed on release");
  const removals = removedIds.filter((id) => id === rule.id).length;
  await releaseCorsFetch("req-1");
  assert.equal(
    removedIds.filter((id) => id === rule.id).length,
    removals,
    "double release is a no-op",
  );
});

test("invalid origins are rejected without installing a rule", async () => {
  rules = [];
  await assert.rejects(() => prepareCorsFetch("req-2", "https://cdn.test/x", "not a url"));
  assert.equal(rules.length, 0);
});
