import React, { useState } from 'react';
import { ItemHead, Tag, Modal, MoreMenu, copyLink, useToast, N } from '../components/ui.jsx';
import { PracticeFrame } from '../components/RecordShell.jsx';
import { AskButton } from '../components/DecideAsync.jsx';
import { KeepDraft } from './Behavior.jsx';
import { updateValue, makeFinal } from '../lib/api.js';
import { isDraftText, tagWord } from '../lib/drafts.js';
import { Icon } from '../components/icons.jsx';

/**
 * A value as a record of its own: the same thread as everything else. Members and leaders change its
 * words by proposing; admins and champions also have Edit.
 */
export function ValuePage({ ctx, id }) {
  const toast = useToast();
  const { org, values, behaviors, term, canEdit, reload, openBehavior } = ctx;
  const v = values.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  if (!v) return <div className="empty">Value not found.</div>;
  const carried = behaviors.filter((b) => b.values.some((x) => x.id === v.id));
  const draft = isDraftText(org, v);

  async function finish() {
    try { await makeFinal('value', v.id); toast('This value is final now.'); await reload(); }
    catch (e) { toast(e.message); }
  }

  return (
    <>
      <PracticeFrame ctx={ctx} kind="value" id={v.id}
        head={(rec, again) => (
          <ItemHead back={ctx.back} backLabel={ctx.backLabel} marker="Value" title={v.name}
            pills={v.is_example && <Tag type="warn">{tagWord(org)}</Tag>}
            actions={<>
              <AskButton ctx={ctx} rec={rec} reload={again} />
              <button type="button" className="btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent('cp-propose-open', { detail: { kind: 'value', id: v.id, as: 'new_value' } }))}>+ Propose a value</button>
              {canEdit && <button type="button" className="btn ghost small" onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit</button>}
              <MoreMenu items={[
                { label: 'Copy link', onClick: () => copyLink(`${window.location.origin}/value/${v.id}`) },
                canEdit && draft && { label: 'Make final', onClick: finish }
              ]} />
            </>} />
        )}
        desc={<p className="lede">{v.description}</p>}
        details={(
          <div className="threadbox">
            <h4 className="recaphead">{term.Many} carrying it <span className="meta">{carried.length}</span></h4>
            {carried.length ? (
              <ul className="vlist">{carried.map((b) => <li key={b.id}><button type="button" className="linkbtn" onClick={() => openBehavior(b.id)}><N n={b.number} /> {b.title}</button></li>)}</ul>
            ) : <p className="meta">No {term.one} carries this value yet.</p>}
          </div>
        )} />
      {editing && (
        <ValueForm value={v} term={term} keepable={draft} toast={toast} onClose={() => setEditing(false)}
          onSave={async (fields) => {
            try {
              await updateValue(v.id, fields);
              toast('Value updated.'); setEditing(false); await reload();
              window.dispatchEvent(new CustomEvent('cp-record-changed', { detail: { id: v.id } }));
            } catch (e) { toast(e.message); }
          }} />
      )}
    </>
  );
}

/** One form for a new or edited value, here and in Admin. */
export function ValueForm({ value, term, keepable = false, onSave, onClose, toast }) {
  const [f, setF] = useState({ name: value?.name ?? '', description: value?.description ?? '' });
  const [keepDraft, setKeepDraft] = useState(false);
  const reworded = !!value && (f.name.trim() !== value.name || f.description.trim() !== (value.description ?? ''));
  return (
    <Modal title={value ? `Edit ${value.name}` : 'New value'} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => {
          if (!f.name.trim()) return toast('Name the value first.');
          onSave({ name: f.name.trim(), description: f.description.trim(), ...(keepable && keepDraft ? { keepDraft: true } : {}) });
        }}>Save value</button>
      </>}>
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">What it means here</label>
      <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      {keepable && reworded && <KeepDraft checked={keepDraft} onChange={setKeepDraft} />}
      <p className="meta" style={{ marginTop: 8 }}>
        Attach it to {term.many} from each {term.one}'s edit form. A value with no {term.one} under it is a poster.
      </p>
    </Modal>
  );
}
