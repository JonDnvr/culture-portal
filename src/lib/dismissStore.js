// Where dismissed reminders are kept. No React here: the sign-up page loads the client without it.
export const KEY = 'cp.dismissed';
export function forgetDismissed() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
