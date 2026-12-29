import React, { useState } from 'react';
import { canStart } from '../lib/agenda.js';
import { goLive } from './startSession.jsx';
import { canProposeOn } from './Activity.jsx';
import { CheckOption, useToast } from './ui.jsx';
import { Icon } from './icons.jsx';
import { keepsKind, labelsFor } from '../lib/itemCore.js';
import SearchPick from './SearchPick.jsx';

/*
 * Ideas between Idea boards and proposals (R11.13b): "Brainstorm this" on a
 * record that takes proposals, and "Send as proposals" on a board's Choose.
 */

/** Starts the Brainstorm ritual about this record. Gone where Brainstorm is off. */
export function BrainstormThis({ ctx, rec }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const ritual = (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.seeded_from === 'brainstorm' && r.filter === 'workshop_board' && !r.archived);
  if (!ritual || rec.draft || !canProposeOn(ctx, rec) || !canStart(ctx, { ritual })) return null;
  const go = async () => {
    setBusy(true);
    try { await goLive(ctx, { ritual, about: { kind: rec.kind, id: rec.id } }); }
    catch (e) { toast(e.message); }
    setBusy(false);
  };
  return <button type="button" className="threadact" disabled={busy} onClick={go}><Icon name="people" />Brainstorm this</button>;
}

/** The records a board can send to, grouped for a picker. */
function targets(ctx, culture) {
  const labels = labelsFor(ctx.org);
  const of = (kind, list, name) => ({ kind, list: (list ?? []).map((x) => ({ id: x.id, name: x[name] })) });
  const behaviors = of('behavior', (ctx.behaviors ?? []).filter((b) => !b.is_draft && !b.archived), 'title');
  const values = of('value', ctx.values, 'name');
  const groups = [[ctx.term.Many, behaviors], ['Values', values]];
  if (!culture) {
    const items = (ctx.items ?? []).filter((i) => ['issue', 'goal', 'rock'].includes(i.kind) && i.state === 'open');
    groups.push(
      [`${labels.issue.many}, goals and ${labels.rock.many.toLowerCase()}`, of('item', items, 'title')],
      ['Themes', of('theme', (ctx.strategy?.themes ?? []).filter((t) => t.active !== false), 'title')],
      ['Measures', of('measure', keepsKind(ctx.org, 'measure') ? (ctx.measures ?? []).filter((m) => m.active !== false) : [], 'name')],
      ['Rituals', of('ritual', (ctx.rituals ?? []).filter((r) => !r.archived), 'name')],
      ['Systems', of('system', (ctx.systems ?? []).filter((s) => !s.archived), 'name')],
      ['Rhythms', of('rhythm', (ctx.rhythms ?? []).filter((r) => !r.archived), 'name')]
    );
  }
  return groups.filter(([, g]) => g.list.length);
}

/** Sends chosen cards to the record the session is about, or another one. */
export function SendProposals({ ctx, board, about, cards, label, act, ticked = null, sent = [], word = 'Send as proposals' }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [skip, setSkip] = useState(() => new Set(ticked ? cards.filter((c) => !ticked.has(c.id)).map((c) => c.id) : []));
  const groups = targets(ctx, board.culture);
  const usual = about && !board.culture ? `${about.kind}:${about.id}` : '';
  const target = to || usual;
  const listed = groups.some(([, g]) => g.list.some((x) => `${g.kind}:${x.id}` === target));
  const gone = (c) => sent.some((s) => s.card === c.id && `${s.kind}:${s.record}` === target);
  const picked = cards.filter((c) => !skip.has(c.id) && !gone(c));

  if (!open) return <p><button type="button" className="btn ghost small" onClick={() => setOpen(true)}>{word}</button></p>;
  const send = async () => {
    const [kind, id] = target === 'new_value' ? [null, null] : target.split(':');
    const out = await act('board_send', { p_cards: picked.map((c) => c.id), p_kind: kind, p_id: id, p_new_value: target === 'new_value' });
    if (!out) return;
    toast(out.sent || out.marked
      ? [out.sent ? `${out.sent} sent as ${out.sent === 1 ? 'a proposal' : 'proposals'}.` : '', out.marked ? `${out.marked} already proposed there, and marked as chosen.` : ''].filter(Boolean).join(' ')
      : 'Those were already sent there.');
    setOpen(false);
    ctx.refreshActivity?.();
  };
  return (
    <div className="wb-box">
      <label className="fl" htmlFor="wb-to">Send to</label>
      <SearchPick id="wb-to" value={target} onChange={setTo} label="Send to" placeholder="Pick one"
        items={[...(about && !board.culture && !listed && usual === target ? [{ id: usual, name: about.name }] : []),
          ...(board.culture ? [{ id: 'new_value', name: 'A new value' }] : []),
          ...groups.flatMap(([name, g]) => g.list.map((x) => ({ id: `${g.kind}:${x.id}`, name: x.name, group: name })))]} />
      <div>
        {cards.map((c) => (
          <CheckOption key={c.id} on={!skip.has(c.id) && !gone(c)} disabled={gone(c)} set={(v) => setSkip((s) => { const n = new Set(s); if (v) n.delete(c.id); else n.add(c.id); return n; })}>{label(c)}{gone(c) && <span className="meta"> · already sent there</span>}</CheckOption>
        ))}
      </div>
      <p className="meta">These words will be visible to the whole organization, because proposals are.</p>
      <div className="wb-row">
        <button type="button" className="btn small" disabled={!target || !picked.length} onClick={send}>Send {picked.length} as {picked.length === 1 ? 'a proposal' : 'proposals'}</button>
        <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}
