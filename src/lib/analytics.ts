import "./posthog.js";

const GA_ID = "G-TWW7WMTWL9";
const BAIDU_ID = "968e7103a8e28fb30f7d69e42b7c82bc";
const LEGACY_PREFERENCE = "rustfs-docs-analytics-v1";
const PREFERENCE = typeof location !== "undefined" && location.hostname === "docs.rustfs.com"
  ? "rustfs-docs-analytics-v2"
  : LEGACY_PREFERENCE;
const SESSION_DENIAL = PREFERENCE + "-denied";
const WRITE_TEST = PREFERENCE + "-writable";
const LIFETIME = 180 * 24 * 60 * 60 * 1000;
const GA_DISABLE = `ga-disable-${GA_ID}` as const;

declare global {
  interface Window {
    dataLayer?: IArguments[];
    gtag?: (...args: unknown[]) => void;
    _hmt?: unknown[][];
    [GA_DISABLE]?: boolean;
  }
}

export function provider(hostname: string) {
  if (hostname === "docs.rustfs.com") return "global";
  if (hostname === "docs.rustfs.com.cn") return "baidu";
  return null;
}

export function parseChoice(value: string | null, now = Date.now()) {
  try {
    const entry = JSON.parse(value ?? "null");
    if (typeof entry?.allowed !== "boolean" || !Number.isSafeInteger(entry.time)) return null;
    if (entry.time > now || now - entry.time >= LIFETIME) return null;
    return { allowed: entry.allowed as boolean, expires: Number(entry.time) + LIFETIME };
  } catch {
    return null;
  }
}

export function cleanReferrer(referrer: string, origin: string) {
  try {
    const url = new URL(referrer);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin === origin ? url.origin + url.pathname : url.origin;
  } catch {
    return "";
  }
}

// A withdrawal must override an older grant even if the browser can still
// read that grant but refuses to overwrite or remove it.
let deniedInMemory = false;

function readChoice() {
  try {
    if (deniedInMemory || sessionStorage.getItem(SESSION_DENIAL) === "1") {
      return { allowed: false, expires: 0 };
    }
    const saved = localStorage.getItem(PREFERENCE);
    if (!saved && PREFERENCE !== LEGACY_PREFERENCE) {
      // A new provider requires a fresh opt-in. Honor unexpired v1 refusals.
      const prior = parseChoice(localStorage.getItem(LEGACY_PREFERENCE));
      if (prior?.allowed === false) return prior;
    }
    const choice = parseChoice(saved);
    if (choice?.allowed) {
      // Check revocability without rewriting the original grant or its expiry.
      localStorage.setItem(WRITE_TEST, "1");
      if (localStorage.getItem(WRITE_TEST) !== "1") return null;
      localStorage.removeItem(WRITE_TEST);
    }
    return choice;
  } catch {
    return null;
  }
}

function load(src: string) {
  const script = document.createElement("script");
  script.async = true;
  script.dataset.docsAnalytics = "";
  script.referrerPolicy = "origin";
  script.src = src;
  document.head.appendChild(script);
}

// Keep one tracker for this document, even when a language switch remounts the layout.
let previous = "";

function stop(reload = true) {
  if (previous && location.hostname === "docs.rustfs.com") window.RustFSPostHog?.reset();
  previous = "";
  window[GA_DISABLE] = true;
  window._hmt?.push(["_setAutoTracking", false]);
  window.gtag?.("consent", "update", { analytics_storage: "denied" });
  document.querySelectorAll("script[data-docs-analytics]").forEach(script => script.remove());
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.trim().split("=")[0];
    if (!name) continue;
    const baidu = name === "HMACCOUNT" || name.endsWith("_" + BAIDU_ID);
    if (!name.startsWith("rustfs_docs_ga") && !baidu) continue;
    document.cookie = `${name}=; Max-Age=0; Path=/`;
    if (baidu) {
      // Baidu uses the parent domain for its first-party cookies.
      const domain = location.hostname.replace(/^docs\./, "");
      document.cookie = `${name}=; Max-Age=0; Path=/; Domain=${domain}`;
    }
  }
  // Unload provider listeners, including any installed by enhanced measurement.
  if (reload) location.reload();
}

export function observeChoice(update: (allowed: boolean | null) => void) {
  let timer: number;
  function refresh() {
    window.clearTimeout(timer);
    const choice = readChoice();
    if (previous && !choice?.allowed) {
      stop();
      return;
    }
    update(choice?.allowed ?? null);
    if (choice?.expires) {
      // A browser timeout cannot cover 180 days in one call.
      timer = window.setTimeout(refresh, Math.min(choice.expires - Date.now(), 2_147_483_647));
    }
  }
  function onStorage(event: StorageEvent) {
    // Ignore write probes from other tabs so they cannot trigger one another.
    if (event.key == null || event.key === PREFERENCE || event.key === SESSION_DENIAL) refresh();
  }
  window.addEventListener(PREFERENCE, refresh);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", refresh);
  refresh();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener(PREFERENCE, refresh);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}

export function saveChoice(allowed: boolean) {
  try {
    const raw = JSON.stringify({ allowed, time: Date.now() });
    localStorage.setItem(PREFERENCE, raw);
    if (localStorage.getItem(PREFERENCE) === raw) {
      if (sessionStorage.getItem(SESSION_DENIAL)) sessionStorage.removeItem(SESSION_DENIAL);
      deniedInMemory = false;
      if (readChoice()?.allowed === allowed) {
        // Reinitialize previously stopped SDKs only after an explicit new grant.
        if (allowed && window[GA_DISABLE]) location.reload();
        else window.dispatchEvent(new Event(PREFERENCE));
        return true;
      }
    }
  } catch {
    // Privacy settings may block storage. Never start a tracker on an unsaved grant.
  }
  if (!allowed) {
    deniedInMemory = true;
    try { localStorage.removeItem(PREFERENCE); } catch { /* Read-only storage. */ }
    try { sessionStorage.setItem(SESSION_DENIAL, "1"); } catch { /* Use memory only. */ }
    // Do not reload into a stale grant. Keep the failure message visible.
    stop(false);
    window.dispatchEvent(new Event(PREFERENCE));
  }
  return false;
}

export function trackPage(path: string) {
  const vendors = provider(location.hostname);
  if (!vendors || !readChoice()?.allowed || path !== location.pathname || previous === path) return;
  if (!/^\/(en|zh|de|fr|ja)(\/|$)/.test(path)) return;

  const page = {
    page_location: location.origin + path,
    page_path: path,
    page_title: document.title,
    page_referrer: previous ? location.origin + previous : cleanReferrer(document.referrer, location.origin),
  };
  const initial = previous === "";
  previous = path;
  if (vendors === "global") {
    window.RustFSPostHog?.capture("$pageview", path);
    if (initial) {
      window.dataLayer ??= [];
      window.gtag = function () { window.dataLayer!.push(arguments); };
      window.gtag("consent", "default", {
        ad_personalization: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        analytics_storage: "granted",
      });
      window.gtag("js", new Date());
      window.gtag("set", page);
      window.gtag("config", GA_ID, {
        send_page_view: false,
        cookie_domain: "none",
        cookie_prefix: "rustfs_docs",
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
      load(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`);
    } else {
      window.gtag?.("set", page);
    }
    // Browser-history measurement must be disabled on the shared GA4 stream.
    window.gtag?.("event", "page_view", page);
  }

  // Baidu also reads campaign parameters outside the manual page URL.
  // Skip that measurement on query-bearing pages, including the first load.
  if (location.search) return;
  if (!window._hmt) {
    window._hmt = [["_setAutoPageview", false]];
    load(`https://hm.baidu.com/hm.js?${BAIDU_ID}`);
  }
  window._hmt.push(["_setReferrerOverride", page.page_referrer]);
  window._hmt.push(["_trackPageview", path]);
}

// Identify the published installation examples locally. Never read the clipboard
// or pass block text, command arguments, URLs or user selections to analytics.
export function installProperties(code: string) {
  if (code.includes("curl -O https://rustfs.com/install_rustfs.sh && bash install_rustfs.sh")) {
    return { product: "server", install_method: "script" };
  }
  const runtime = code.match(/^(docker|podman) run -d\s/m)?.[1];
  if (runtime && code.includes("rustfs/rustfs:")) return { product: "server", install_method: runtime };
  if (/^docker compose (?:--profile observability |-f docker-compose\.yml )up -d\b/m.test(code)) {
    return { product: "server", install_method: "compose" };
  }
  if (/^helm upgrade --install rustfs-operator /m.test(code)) return { product: "operator", install_method: "helm" };
  if (/^helm (?:upgrade --install|install) rustfs /m.test(code)) return { product: "server", install_method: "helm" };
  return null;
}

export function observeInstallCopies(path: string) {
  if (location.hostname !== "docs.rustfs.com" || !/^\/(en|zh|de|fr|ja)\/installation\//.test(path)) return;
  // Fumadocs sets data-checked after the code block's clipboard write resolves.
  // Failed writes, generic Copy Markdown actions and unrelated examples do not count.
  const observer = new MutationObserver(records => {
    for (const { target } of records) {
      if (!(target instanceof HTMLButtonElement) || !target.hasAttribute("data-checked")) continue;
      if (path !== location.pathname || path !== previous || !readChoice()?.allowed) return;
      const code = target.closest("figure.shiki")?.querySelector("pre code")?.textContent;
      const fields = code && installProperties(code);
      if (fields) window.RustFSPostHog?.capture("install_command_copy", path, fields);
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-checked"] });
  return () => observer.disconnect();
}
