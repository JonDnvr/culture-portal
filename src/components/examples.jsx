import React, { useEffect, useState } from 'react';
import { clearExampleContent, boardCall } from '../lib/api.js';
import { useToast, confirmAction } from './ui.jsx';

/** Of these examples, the ones someone gave an owner or wrote how to practice ahead. Their own sample text doesn't count. */
export async function teamAdded(ctx, ids) {
  const rows = ctx.behaviors.filter((b) => ids.includes(b.id));
  if (!rows.length) return [];
  const state = await boardCall('practice_state', { o: ctx.org.id });
  return rows.filter((b) => b.owner_id || state[b.id]?.draft).sort((a, b) => a.number - b.number);
}
/** The line a removal confirmation carries; '' when nothing of the team's goes with it. */
export const teamAddedLine = (rows) => (rows.length
  ? `${rows.length} of these ${rows.length === 1 ? 'has' : 'have'} an owner or writing your team added: ${rows.map((b) => `${b.number}. ${b.title}`).join('; ')}.` : '');

/**
 * Deletes everything still marked as an example, after asking. Used on the
 * home page's example note and in Admin, About Us; editors only.
 */
export function ClearExamplesButton({ ctx, className = 'btn small' }) {
  const { org, term, refreshOrgs, reload } = ctx;
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function clear() {
    let added = '';
    try { added = teamAddedLine(await teamAdded(ctx, ctx.behaviors.filter((b) => b.is_example).map((b) => b.id))); }
    catch (e) { toast(e.message); return; }
    const ok = await confirmAction({
      title: 'Delete everything still marked as an example?',
      body: `Example values, ${term.many}, systems, rituals, sessions, recognition, stories, and awards go. ` +
        'Anything you have edited is yours and stays. This cannot be undone.' + (added ? ` ${added}` : ''),
      action: 'Clear example content'
    });
    if (!ok) return;
    setBusy(true);
    try {
      await clearExampleContent(org.id);
      toast('Example content cleared.');
      await refreshOrgs();
      reload();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <button className={className} onClick={clear} disabled={busy}>
      {busy ? 'Clearing…' : 'Clear example content'}
    </button>
  );
}

/** One click takes an example behavior or value away. Shown only while the organization has example content. */
export function RemoveExample({ ctx, kind, row, onDone, className = 'btn ghost small' }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!ctx.canEdit || !ctx.org.has_example_content || !row?.is_example) return null;
  const remove = async (e) => {
    e.stopPropagation();
    setBusy(true);
    try {
      const added = kind === 'behavior' ? teamAddedLine(await teamAdded(ctx, [row.id])) : '';
      if (added && !(await confirmAction({ title: 'Remove this example?', body: `${row.number}. ${row.title} has an owner or writing your team added, and that goes with it. This cannot be undone.`, action: 'Remove it' }))) { setBusy(false); return; }
      const how = await boardCall('remove_example', { p_kind: kind, p_id: row.id });
      toast(how === 'archived' ? 'Archived: it has stories, recognition, or comments of your own.' : 'Example removed.');
      await ctx.refreshOrgs?.();
      await ctx.reload?.();
      await onDone?.();
    } catch (er) { toast(er.message); setBusy(false); }
  };
  return <button type="button" className={className} disabled={busy} onClick={remove}>Remove</button>;
}

const KINDS = {
  sessions: ['session', 'sessions'], recognition: ['recognition', 'recognitions'], stories: ['story', 'stories'], awards: ['award', 'awards'],
  items: ['item', 'items'], themes: ['theme', 'themes'], 'award types': ['award type', 'award types'], teams: ['team', 'teams'],
  rituals: ['ritual', 'rituals'], systems: ['system', 'systems']
};
/** "3 sessions, 1 story, and 2 teams": what remove_other_examples would delete. */
export function leftoverWords(counts) {
  const bits = Object.keys(KINDS).filter((k) => counts?.[k]).map((k) => `${counts[k]} ${KINDS[k][counts[k] === 1 ? 0 : 1]}`);
  const n = Object.keys(KINDS).reduce((sum, k) => sum + (counts?.[k] ?? 0), 0);
  const list = bits.length < 3 ? bits.join(' and ') : `${bits.slice(0, -1).join(', ')}, and ${bits.at(-1)}`;
  return { n, list };
}

/** The examples that aren't behaviors or values, counted; null while loading or for someone who can't remove them. */
export function useLeftovers(ctx, turn = 0) {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    let live = true;
    if (ctx.canEdit) boardCall('example_leftovers', { o: ctx.org.id }).then((r) => live && setCounts(r)).catch(() => {});
    return () => { live = false; };
  }, [ctx.org.id, ctx.canEdit, turn]);
  return counts;
}

/** After Finish: examples left over can still go in one step. */
export function LeftoverExamples({ ctx }) {
  const [turn, setTurn] = useState(0);
  const counts = useLeftovers(ctx, turn);
  const toast = useToast();
  const { n, list } = leftoverWords(counts);
  if (!n) return null;
  const remove = async () => {
    try { await boardCall('remove_other_examples', { o: ctx.org.id }); toast('Examples removed.'); setTurn((x) => x + 1); ctx.reload?.(); }
    catch (e) { toast(e.message); }
  };
  return <section className="notice">Still here as examples: {list}. <button type="button" className="btn ghost small" onClick={remove}>Remove the remaining examples ({n})</button></section>;
}
