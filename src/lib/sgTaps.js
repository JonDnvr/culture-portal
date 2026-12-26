// Small groups' buttons. Changes run one after another, so a quick second tap is
// never dropped, and what a toggle sends is worked out from the state the one
// before it left.

/** Pressed twice while the first is on its way, these still happen once. */
const ONCE = new Set(['sg_show', 'sg_step', 'sg_make', 'sg_to_board']);

/**
 * run(fn, args) makes one change and reads the run again; latest() is the newest
 * read. args may be a function of that. With `at`, the change is dropped if the
 * screen it was tapped on has been left.
 */
export function tapQueue(run, latest) {
  let tail = Promise.resolve();
  const waiting = new Set();
  return (fn, args = {}, at = undefined) => {
    const key = ONCE.has(fn) ? `${fn}:${at ?? ''}:${JSON.stringify(args)}` : null;
    if (key && waiting.has(key)) return Promise.resolve(false);
    if (key) waiting.add(key);
    const done = tail.then(() => {
      const d = latest();
      if (at !== undefined && d?.at !== at) return false;
      return run(fn, typeof args === 'function' ? args(d) : args);
    }).finally(() => { if (key) waiting.delete(key); });
    tail = done.catch(() => {});
    return done;
  };
}

/** Your own mark on a round: 'first' or 'second'. Tapping it again takes it off. */
export const roundMark = (at, key, mark) => (d) => ({
  p_key: key, p_mark: mark,
  p_on: !d.mine.some((m) => m.round === at && m.slot === (mark === 'first' ? 0 : 1) && m.key === key)
});
/** Your own keep, reword or retire on the i-th one. */
export const stillMark = (i, key, choice) => (d) => ({ p_key: key, p_mark: choice, p_on: !d.mine.some((m) => m.round === i && m.key === choice) });
export const settle = (key, choice) => (d) => ({ p_key: key, p_choice: d.settled[key] === choice ? null : choice });
/** The group's picks with one added or taken off. */
export const pick = (at, key) => (d) => {
  const now = d.box?.at === at ? d.box.picks : [];
  return { p_at: at, p_picks: now.includes(key) ? now.filter((k) => k !== key) : [...now, key] };
};
export const ready = (at) => (d) => ({ p_at: at, p_ready: !(d.box?.at === at && d.box.ready) });
