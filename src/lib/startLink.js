// The free trial's page is /start. The older address, /?mode=create, is on links already sent and saved.

const withQuery = (path, q) => { const s = q.toString(); return s ? `${path}?${s}` : path; };

/** Where a signed-out visitor at /?mode=create goes, keeping the rest of the query (source and utm). Null otherwise. */
export function startAddress(search) {
  const q = new URLSearchParams(search);
  if (q.get('mode') !== 'create') return null;
  q.delete('mode');
  return withQuery('/start', q);
}

/** Where a signed-in visitor at /start goes: the portal, which offers to start one if they have none. */
export function signedInAddress(search) {
  const q = new URLSearchParams(search);
  q.set('mode', 'create');
  return withQuery('/', q);
}

/** An emailed link that couldn't sign them in: the sign-in form, still headed where the link was going. */
export const signInNext = (next) => `/?mode=signin${String(next ?? '').startsWith('/?open=') ? `&${next.slice(2)}` : ''}`;
