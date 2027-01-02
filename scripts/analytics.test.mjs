import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Node 24 runs the actual client helpers, without importing the React layout.
const { parseChoice, cleanReferrer, provider, installProperties } = await import(new URL("../src/lib/analytics.ts", import.meta.url).href);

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
  assert.equal(provider("docs.rustfs.com"), "global");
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

test("only a current, revocable grant enables the configured providers", async (t) => {
  const key = "rustfs-docs-analytics-v2";
  const local = new Map([[key, JSON.stringify({ allowed: true, time: Date.now() })]]);
  const session = new Map();
  const captured = /** @type {unknown[][]} */ ([]);
  const browser = Object.assign(new EventTarget(), {
    clearTimeout() {}, setTimeout() { return 1; },
    RustFSPostHog: {
      /** @param {...unknown} args */
      capture(...args) { captured.push(args); },
      reset() { captured.push(["reset"]); },
    },
  });
  let readOnly = true;
  let removals = 0;
  let reloads = 0;
  let loads = 0;
  const page = { hostname: "docs.rustfs.com", origin: "https://docs.rustfs.com", pathname: "/en", search: "", reload() { reloads++; } };
  /** @param {Map<string, string>} values */
  const storage = values => ({
    /** @param {string} name */
    getItem(name) { return values.get(name) ?? null; },
    /** @param {string} name @param {string} value */
    setItem(name, value) {
      if (readOnly && values === local) throw Error("read-only");
      values.set(name, value);
    },
    /** @param {string} name */
    removeItem(name) {
      if (name === key) removals++;
      if (readOnly && values === local) throw Error("read-only");
      values.delete(name);
    },
  });
  for (const [name, value] of Object.entries({
    window: browser, location: page, localStorage: storage(local), sessionStorage: storage(session),
    document: Object.assign(new EventTarget(), {
      cookie: "", title: "Docs", referrer: "",
      head: { appendChild() { loads++; } },
      createElement() { return { dataset: {} }; }, querySelectorAll() { return []; },
    }),
  })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior);
      else Reflect.deleteProperty(globalThis, name);
    });
  }

  // Previously granted v1 consent cannot enable a new provider. Refusals carry over.
  const legacy = "rustfs-docs-analytics-v1";
  local.delete(key);
  readOnly = false;
  for (const allowed of [true, false]) {
    local.set(legacy, JSON.stringify({ allowed, time: Date.now() }));
    const module = await import(new URL("../src/lib/analytics.ts?old" + allowed, import.meta.url).href);
    const unsubscribe = module.observeChoice(/** @param {boolean | null} choice */ choice => {
      assert.equal(choice, allowed ? null : false);
    });
    module.trackPage("/en");
    unsubscribe();
    assert.equal(loads, 0);
    assert.deepEqual(captured, []);
  }
  // The mirror keeps its previous preference and only loads Baidu.
  page.hostname = "docs.rustfs.com.cn";
  local.set(legacy, JSON.stringify({ allowed: true, time: Date.now() }));
  const mirror = await import(new URL("../src/lib/analytics.ts?mirror", import.meta.url).href);
  mirror.trackPage("/en");
  assert.equal(loads, 1);
  assert.deepEqual(captured, []);
  Reflect.deleteProperty(browser, "_hmt");
  loads = 0;
  page.hostname = "docs.rustfs.com";
  local.delete(legacy);
  local.set(key, JSON.stringify({ allowed: true, time: Date.now() }));
  readOnly = true;

  // The first rejection occurs before a provider has ever been loaded.
  const first = await import(new URL("../src/lib/analytics.ts?first", import.meta.url).href);
  first.trackPage("/en");
  assert.equal(loads, 0);
  assert.equal(first.saveChoice(false), false);
  assert.equal(removals, 1);
  assert.ok(local.has(key));
  readOnly = false;
  const next = await import(new URL("../src/lib/analytics.ts?next", import.meta.url).href);
  next.trackPage("/en");
  assert.equal(loads, 0, "session denial overrides the readable old grant");

  // Simulate a later fresh visit, then make storage read-only during tracking.
  session.clear();
  Reflect.deleteProperty(browser, "ga-disable-G-TWW7WMTWL9");
  const unsubscribe = next.observeChoice(() => {});
  page.search = "?q=private";
  next.trackPage("/en");
  next.trackPage("/en");
  assert.equal(loads, 1, "only Google loads on a query-bearing page");
  assert.doesNotMatch(JSON.stringify(window.dataLayer), /private/);
  assert.deepEqual(captured, [["$pageview", "/en"]]);
  readOnly = true;
  assert.equal(next.saveChoice(false), false);
  assert.equal(removals, 2);
  assert.equal(window["ga-disable-G-TWW7WMTWL9"], true);
  session.clear();
  readOnly = false;
  browser.dispatchEvent(new Event("storage"));
  page.pathname = "/en/installation";
  page.search = "";
  next.trackPage(page.pathname);
  assert.equal(loads, 1, "in-memory withdrawal wins even if the session marker disappears");
  assert.equal(reloads, 0, "never reload into a stale grant");
  assert.deepEqual(captured, [["$pageview", "/en"], ["reset"]]);
  unsubscribe();

  // Expiry on an open page also clears both shared identifiers.
  const active = await import(new URL("../src/lib/analytics.ts?expiry", import.meta.url).href);
  const stopObserving = active.observeChoice(() => {});
  active.trackPage(page.pathname);
  local.set(key, JSON.stringify({ allowed: true, time: Date.now() - 180 * 86400000 }));
  browser.dispatchEvent(new Event("pageshow"));
  active.trackPage(page.pathname);
  assert.deepEqual(captured.slice(2), [["$pageview", "/en/installation"], ["reset"]]);
  assert.equal(reloads, 1);
  stopObserving();
});

test("only installation commands produce fixed labels, never command text", () => {
  for (const [command, method] of [
    ["curl -O https://rustfs.com/install_rustfs.sh && bash install_rustfs.sh", "script"],
    ["docker run -d -e PRIVATE=example rustfs/rustfs:latest", "docker"],
    ["podman run -d docker.io/rustfs/rustfs:latest", "podman"],
    ["docker compose -f docker-compose.yml up -d rustfs", "compose"],
    ["helm upgrade --install rustfs chart", "helm"],
  ]) {
    assert.deepEqual(installProperties(command ?? ""), { product: "server", install_method: method });
  }
  assert.deepEqual(installProperties("helm upgrade --install rustfs-operator chart"),
    { product: "operator", install_method: "helm" });
  for (const command of ["", "docker pull rustfs/rustfs:latest", "docker run -d other",
    "docker ps", "curl --fail http://localhost:9000/health", "helm upgrade rustfs chart"]) {
    assert.equal(installProperties(command), null);
  }
});
