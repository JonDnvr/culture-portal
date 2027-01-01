import React, { useEffect, useState } from 'react';
import { useToast, pad, Tag } from './ui.jsx';
import { reorderBehaviors, createBehavior, listArchivedBehaviors } from '../lib/api.js';
import { categoriesOf } from '../lib/categories.js';
import { tagWord } from '../lib/drafts.js';
import { BehaviorForm } from './lazy.jsx';

export function Rotation({ ctx }) {
  const { org, behaviors, values, categories, canEdit, openBehavior, reload, term } = ctx;
  const [order, setOrder] = useState(behaviors.map((b) => b.id));
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [adding, setAdding] = useState(false);
  const toast = useToast();

  useEffect(() => { setOrder(behaviors.map((b) => b.id)); }, [behaviors.map((b) => b.id).join(',')]);

  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));

  // The numbers the list can't have: unpublished and archived behaviors keep theirs.
  const [archived, setArchived] = useState([]);
  useEffect(() => { if (editing) listArchivedBehaviors(org.id).then(setArchived).catch(() => {}); }, [editing, org.id]);
  const held = new Set([...archived, ...(ctx.draftBehaviors ?? [])].map((b) => b.number));
  let last = 0;
  const numbers = order.map(() => { do last += 1; while (held.has(last)); return last; });

  function drop(targetId) {
    if (!dragging || dragging === targetId) return;
    const next = order.filter((id) => id !== dragging);
    next.splice(next.indexOf(targetId), 0, dragging);
    setOrder(next);
  }

  async function save() {
    try {
      await reorderBehaviors(org.id, order);
      toast('Order saved. Numbers follow the order.');
      setEditing(false);
      reload();
    } catch (e) { toast(e.message); }
  }

  return (
    <section>
      <div className="sectionhead">
        <h2>Rotation</h2>
        <span className="note">
          {canEdit && (editing
            ? <>
                <button className="btn small" onClick={save}>Save order</button>{' '}
                <button className="btn ghost small" onClick={() => { setOrder(behaviors.map((b) => b.id)); setEditing(false); }}>Cancel</button>
              </>
            : <>
                <button className="btn ghost small" onClick={() => setEditing(true)}>Reorder</button>{' '}
                <button type="button" className="capadd" onClick={() => setAdding(true)}>+ {term.One}</button>
              </>)}
        </span>
      </div>

      {editing && (
        <div className="notice">Drag a {term.one} to move it. Saving renumbers the list in this order. Unpublished and archived ones keep their numbers.</div>
      )}

      <div className="rowlist">
        {order.map((id, i) => {
          const b = byId[id];
          if (!b) return null;
          return (
            <div key={id}
              className={`row${editing ? ' draggable' : ''}${dragging === id ? ' dragging' : ''}`}
              draggable={editing}
              onDragStart={() => setDragging(id)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => { e.preventDefault(); drop(id); }}>
              <div>
                <div className="t rotline">
                  {editing && <span className="grip">⠿</span>}
                  <span className="rottitle"><span className="bnum">{pad(editing ? numbers[i] : b.number)}.</span> {b.title}</span>
                  {b.description && <span className="rotdesc">{b.description}</span>}
                </div>
                <div className="tagrow">
                  {b.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
                  {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
                  {b.id === org.weekly_behavior_id && <Tag type="live">Featured now</Tag>}
                  {b.is_example && <Tag type="warn">{tagWord(ctx.org)}</Tag>}
                </div>
              </div>
              <div className="rowactions">
                {!editing && <button className="btn small" onClick={() => openBehavior(b.id)}>Open</button>}
              </div>
            </div>
          );
        })}
      </div>

      {adding && (
        <BehaviorForm title={`New ${term.one}`} term={term} values={values} categories={categories} toast={toast} wide
          onClose={() => setAdding(false)}
          onSave={async (fields) => {
            const b = await createBehavior(org.id, fields);
            toast(`${term.One} added.`);
            setAdding(false);
            await reload();
            openBehavior(b.id);
          }} />
      )}
    </section>
  );
}
