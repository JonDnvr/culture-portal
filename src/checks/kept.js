// A result taken without signing in, held in this browser while its owner resets their password, then saved to their
// account the next time that same email signs in at /checks. It holds their comment, so it goes as soon as it is saved
// or after 4 days. What stays behind is only the result's id, so the screen still showing it doesn't save it again.
const KEY = 'hlg_kept_result';
const SAVED = 'hlg_kept_saved';
export const KEPT_FOR = 4 * 86400000;

const clean = (e) => String(e ?? '').trim().toLowerCase();
const local = () => { try { return window.localStorage; } catch { return null; } };
const read = (s, key) => { try { return JSON.parse(s.getItem(key)); } catch { return null; } };
const savedIds = (s) => { const v = read(s, SAVED); return Array.isArray(v) ? v : []; };
const attempt = (fn) => { try { fn(); } catch { /* storage full or blocked */ } };

/** result: { id, kind, answers, comment, mix } */
export function holdResult(email, result, s = local(), now = Date.now()) {
  if (s) attempt(() => s.setItem(KEY, JSON.stringify({ email: clean(email), at: now, result })));
}

export function dropExpired(s = local(), now = Date.now()) {
  if (!s) return;
  const k = read(s, KEY);
  if (k && !(now - k.at < KEPT_FOR)) attempt(() => s.removeItem(KEY));
}

/** Has this result already gone into an account from the kept copy? */
export const savedFromKept = (id, s = local()) => !!(s && id && savedIds(s).includes(id));

/** The screen saved it itself, to the email it was held for: the copy isn't needed. */
export function forgetKept(id, email, s = local()) {
  if (!s) return;
  const k = read(s, KEY);
  if (k && k.result?.id === id && k.email === clean(email)) attempt(() => s.removeItem(KEY));
}

let pending = null;
/** Saves the kept result if it is for this email. insert(result) throws when it can't, and the copy stays for next time. */
export function saveKept(email, insert, s = local(), now = Date.now()) {
  pending ??= (async () => {
    if (!s) return false;
    dropExpired(s, now);
    const k = read(s, KEY);
    if (!k || k.email !== clean(email)) return false;
    // Taken before the request goes, so another tab or a second sign-in event can't save it too.
    attempt(() => s.removeItem(KEY));
    attempt(() => s.setItem(SAVED, JSON.stringify([...savedIds(s), k.result.id].slice(-5))));
    try { await insert(k.result); return true; } catch {
      attempt(() => s.setItem(SAVED, JSON.stringify(savedIds(s).filter((x) => x !== k.result.id))));
      attempt(() => { if (!s.getItem(KEY)) s.setItem(KEY, JSON.stringify(k)); });
      return false;
    }
  })().finally(() => { pending = null; });
  return pending;
}
