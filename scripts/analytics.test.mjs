import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Node 24 runs the actual client helpers, without importing the React layout.
const { parseChoice, cleanReferrer, provider } = await import(new URL("../src/lib/analytics.ts", import.meta.url).href);

test("grants must be explicit, well formed, and less than 180 days old", () => {
  const now = Date.now();
  for (const value of [null, "bad", "{}", "null", '{"allowed":"true"}',
    JSON.stringify({ allowed: true, time: now + 1 }),
    JSON.stringify({ allowed: true, time: now - 180 * 86400000 })]) {
    assert.equal(parseChoice(value, now), null);
  }
  for (const allowed of [true, false]) {
    assert.equal(parseChoice(JSON.stringify({ allowed, time: now }), now).allowed, allowed);
  }
});

test("mirrors and previews never use the English GA stream", () => {
  assert.equal(provider("docs.rustfs.com"), "both");
  assert.equal(provider("docs.rustfs.com.cn"), "baidu");
  assert.equal(provider("localhost"), null);
});

test("referrers retain at most a local path or an external origin", () => {
  const origin = "https://docs.rustfs.com";
  assert.equal(cleanReferrer(origin + "/en?query=x#extra", origin), origin + "/en");
  assert.equal(cleanReferrer("https://example.org/private?q=x#extra", origin), "https://example.org");
  for (const value of ["", "invalid", "file:///private"]) assert.equal(cleanReferrer(value, origin), "");
});

test("no static third-party analytics scripts and no edge rewriting on localized pages", () => {
  const headers = readFileSync("public/_headers", "utf8");
  for (const locale of ["en", "zh", "de", "fr", "ja"]) {
    const html = readFileSync(`dist/public/${locale}/index.html`, "utf8");
    assert.doesNotMatch(html, /googletagmanager\.com\/gtag|hm\.baidu\.com\/hm\.js/);
    for (const path of ["/" + locale, "/" + locale + "/*"]) {
      assert.ok(headers.includes(`\n${path}\n  Cache-Control: public, max-age=0, must-revalidate, no-transform`));
    }
  }
});
