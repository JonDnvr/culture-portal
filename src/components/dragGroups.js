/** Dragging things into groups: the same pieces for notes, values, areas, and people. */
const KIND = 'application/x-cp-ids';

/** Dragging one of the chosen takes all of them. */
export const dragged = (id, chosen = []) => (chosen.includes(id) ? chosen : [id]);

/** A thing that can be picked up. Not a <button>: some browsers never start a drag from one. */
export const dragOf = (ids, on = true) => (on ? {
  draggable: true,
  onDragStart: (e) => {
    e.dataTransfer.setData(KIND, JSON.stringify(ids));
    e.dataTransfer.setData('text/plain', ids.join(' '));
    e.dataTransfer.effectAllowed = 'move';
    e.stopPropagation();
  }
} : {});

const ours = (e) => Array.from(e.dataTransfer.types).includes(KIND);

/** A place to drop. It is outlined while something of ours is over it, and only the innermost one. */
export const dropOn = (fn, on = true) => (on ? {
  onDragOver: (e) => {
    if (!ours(e)) return;
    e.preventDefault(); e.stopPropagation();
    const at = e.currentTarget;
    at.ownerDocument?.querySelectorAll('.drag-over').forEach((x) => { if (x !== at) x.classList.remove('drag-over'); });
    at.classList.add('drag-over');
  },
  onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drag-over'); },
  onDrop: (e) => {
    if (!ours(e)) return;
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.classList.remove('drag-over');
    try { const ids = JSON.parse(e.dataTransfer.getData(KIND)); if (Array.isArray(ids)) fn(ids); } catch { /* not a list of ours */ }
  }
} : {});

/** Makes a draggable tile work as a toggle button for a mouse, a finger, and a keyboard. */
export const tile = (pick, disabled, pressed) => ({
  role: 'button',
  tabIndex: disabled ? -1 : 0,
  'aria-disabled': disabled || undefined,
  'aria-pressed': pressed,
  onClick: () => { if (!disabled) pick(); },
  onKeyDown: (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    if (!disabled) pick();
  }
});
