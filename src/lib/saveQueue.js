/**
 * Saves what is typed, one box per key: after a pause, or at once on flush.
 * One write at a time for a box, and the newest words are written last, so an
 * older text never lands over them. save(key, text) writes; onState(key, state)
 * hears 'saving', 'saved' or 'error'. Words that failed stay, for flush to retry.
 */
export function saveQueue(save, { wait = 1500, onState = () => {} } = {}) {
  const boxes = new Map();
  let closed = false;

  const run = (key) => {
    const b = boxes.get(key);
    clearTimeout(b.timer);
    b.due = true;
    if (b.running) return b.running;
    if (closed || !b.dirty) return Promise.resolve(true);
    b.running = (async () => {
      // Typed again while writing: it waits out its own pause, unless a flush asked meanwhile.
      while (b.dirty && b.due && !closed) {
        const text = b.text;
        b.dirty = false;
        onState(key, 'saving');
        try { await save(key, text); } catch {
          b.dirty = true;
          b.running = null;
          onState(key, 'error');
          return false;
        }
      }
      b.running = null;
      if (!b.dirty) onState(key, 'saved');
      return true;
    })();
    return b.running;
  };

  return {
    push(key, text) {
      if (closed) return;
      const b = boxes.get(key) ?? {};
      boxes.set(key, b);
      clearTimeout(b.timer);
      Object.assign(b, { text, dirty: true, due: false, timer: setTimeout(() => run(key), wait) });
      onState(key, 'saving');
    },
    /** Writes now what is waiting (one box, or all). False if any of it would not save. */
    flush(key) {
      const keys = key === undefined ? [...boxes.keys()] : boxes.has(key) ? [key] : [];
      return Promise.all(keys.map(run)).then((done) => done.every(Boolean));
    },
    /** Writes nothing more. Resolves once a write already on its way is over. */
    discard() {
      closed = true;
      return Promise.all([...boxes.values()].map((b) => { clearTimeout(b.timer); return b.running; }));
    }
  };
}
