/**
 * The session being run right now, if any: a live session (by its id), or a
 * run on one screen, which ties items to itself when it's saved. Items Miles
 * adds while one is open belong to that session.
 */
let active = null;

/** Mark a session as running; returns the function that unmarks it. */
export function setActiveSession(s) {
  active = s;
  return () => { if (active === s) active = null; };
}

export const activeSession = () => active;

/**
 * The rhythm or team page on screen, if any, so Miles starts from it.
 * Returns the function that clears it when the page closes.
 */
let shown = null;
export function setOnScreen(s) {
  shown = s;
  return () => { if (shown === s) shown = null; };
}
export const onScreen = () => shown;
