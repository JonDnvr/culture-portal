/**
 * Self-repair after a release (R11.10.1). While a release rolls out, a missing
 * /assets/ file is answered with index.html and status 200, and a browser may
 * have kept that page under the file's name. A plain reload reads the same
 * copy again, so every file the page knows of is fetched afresh first.
 * Shared by the portal and /checks.
 */
const KEY = 'cp-repaired';
export const UPDATING = 'Updating the portal…';
export const isChunkError = (e) => /dynamically imported module|Importing a module script failed|Loading chunk|Unable to preload CSS/i.test(String(e?.message ?? e));

const entryOf = (html) => /<script[^>]*type="module"[^>]*src="([^"]*\/assets\/[^"]+)"/.exec(html)?.[1] ?? null;
const build = () => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src') ?? null;

/** Builds that have had their one automatic reload; null when that can't be remembered. */
function reloaded() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return null; }
}
export function mayRecover() {
  const done = reloaded();
  return !!done && !done.includes(build());
}

/** Every same-origin script and stylesheet the error or the page knows of. */
function known(message) {
  const urls = new Set();
  const add = (u) => {
    if (!u) return;
    const x = new URL(u, window.location.href);
    if (x.origin === window.location.origin && /^\/assets\/.+\.(js|css)$/.test(x.pathname)) urls.add(x.href);
  };
  (String(message).match(/(https?:\/\/|\/assets\/)[^\s'"]+\.(js|css)/g) ?? []).forEach(add);
  document.querySelectorAll('script[src], link[rel="modulepreload"], link[rel="stylesheet"]').forEach((n) => add(n.src || n.href));
  performance.getEntriesByType('resource').forEach((r) => add(r.name));
  return urls;
}

/** True once every file comes back as script or style; false if one still does not by the limit. */
export async function repair(error, { wait = 3000, limit = 30000 } = {}) {
  const urls = known(error?.message ?? error);
  const good = new Set();
  const started = Date.now();
  for (;;) {
    // A Set grows while it is read, so the imports found on the way are fetched too.
    for (const url of urls) {
      if (good.has(url)) continue;
      try {
        const res = await fetch(url, { cache: 'reload' });
        if (!/javascript|text\/css/i.test(res.headers.get('content-type') ?? '')) continue;
        const text = await res.text();
        good.add(url);
        if (/\.js$/.test(url)) {
          for (const m of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g)) urls.add(new URL(m[1], url).href);
        }
      } catch { /* offline or cut off: try again */ }
    }
    if (good.size === urls.size) return true;
    // Another release since this page loaded: its old files are gone for good,
    // and the new page is what will work.
    try {
      const now = entryOf(await (await fetch(window.location.pathname, { cache: 'no-store' })).text());
      if (now && build() && now !== build()) return true;
    } catch { /* try again */ }
    if (Date.now() - started >= limit) return false;
    await new Promise((r) => setTimeout(r, wait));
  }
}

let running = null;
/**
 * Repair, then reload. On its own this happens at most once per build and only
 * if the repair worked; `manual` (the Reload button) always reloads. Resolves
 * false when the error should stay on screen.
 */
export function recover(error, { manual = false, ...timing } = {}) {
  running ??= (async () => {
    if (!manual && !mayRecover()) return false;
    const ok = await repair(error, timing);
    if (!manual) {
      if (!ok) return false;
      sessionStorage.setItem(KEY, JSON.stringify([...reloaded(), build()]));
    }
    window.location.reload();
    return true;
  })().finally(() => { running = null; });
  return running;
}
