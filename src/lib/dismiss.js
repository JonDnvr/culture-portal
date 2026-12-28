import { useState } from 'react';
import { KEY } from './dismissStore.js';

// Reminders dismissed from the top of the page, by id. Signing in forgets
// them (forgetDismissed), so each comes back at the next sign-in (R10.11).
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };

/** [ids dismissed, set(id, on)]: on dismisses it, off brings it back. */
export function useDismissed() {
  const [ids, setIds] = useState(read);
  return [ids, (id, on = true) => {
    const next = [...read().filter((x) => x !== id), ...(on ? [id] : [])];
    setIds(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }];
}
