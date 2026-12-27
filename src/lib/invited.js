// A personal survey invitation we emailed (/checks?…&t=<token>) can lead to the trial. The token is kept for this
// tab only, so the server can check it was sent to the address typed. It proves nothing for any other address.
const KEY = 'cp.invite';

export function captureInvite(referrer, origin, store) {
  try {
    const from = new URL(referrer);
    const token = from.origin === origin && from.pathname.startsWith('/checks') ? from.searchParams.get('t') : null;
    if (token) (store ?? window.sessionStorage).setItem(KEY, token);
  } catch { /* no referrer, or private browsing: they confirm by email */ }
}

export function invitedBy(store) {
  try { return (store ?? window.sessionStorage).getItem(KEY) ?? undefined; } catch { return undefined; }
}
