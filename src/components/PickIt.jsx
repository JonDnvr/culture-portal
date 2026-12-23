import React, { useState } from 'react';
import { useSessionRun } from '../lib/sessionRun.js';
import { isOpen, labelsFor } from '../lib/itemCore.js';
import { ownerChoices } from './CloseOptions.jsx';
import { showToast } from './ui.jsx';

/** The open issue already raised on a rock, measure, action item or decision. */
export function issueOn(ctx, kind, row) {
  const key = kind === 'measure' ? 'measure_id' : 'parent_id';
  return (ctx.items ?? []).find((x) => x.kind === 'issue' && x[key] === row.id && isOpen(x) && !x.archived) ?? null;
}

/** An issue starts as a question worth answering. */
function howTo(kind, row) {
  const name = row.title ?? row.name;
  if (kind === 'measure') return `How to get ${row.name ?? name} to target`;
  if (kind === 'commitment') return `How to get "${name}" done`;
  if (kind === 'decision') return `How to make "${name}" work`;
  return `How to get "${name}" back on track`;
}

/**
 * Pick it (R11.1): puts a line on the session's list for today. An issue goes
 * on as it is; anything else gets an issue tied to it, or the open one it
 * already has. Shows only while a ritual is running.
 */
export default function PickIt({ ctx, kind, row }) {
  const run = useSessionRun();
  const [busy, setBusy] = useState(false);
  if (!run?.running || !ctx.org.execute_enabled || !row?.id || row.archived || row.level === 'private') return null;
  const issue = kind === 'issue' ? row : issueOn(ctx, kind, row);
  if (kind === 'measure' ? row.active === false : !isOpen(row) && !(issue && kind !== 'issue')) return null;
  const on = !!issue && run.picks.includes(issue.id);
  const flip = async () => {
    setBusy(true);
    try {
      let it = issue;
      if (!it) {
        const owned = ownerChoices(ctx).some((p) => p.user_id === row.owner_id);
        it = await run.raise({
          kind: 'issue', issue_type: 'blocker', title: howTo(kind, row), owner_id: owned ? row.owner_id : ctx.userId,
          level: row.level ?? 'org', team_id: row.team_id ?? null, requested_by: row.level === 'person' ? row.requested_by ?? null : null,
          theme_id: row.theme_id ?? null, ...(kind === 'measure' ? { measure_id: row.id } : { parent_id: row.id })
        });
      }
      await run.pick(it.id, !on);
      if (!issue) showToast(`On today's list: ${it.title}`);
    } catch (e) { showToast(e.message); }
    setBusy(false);
  };
  const what = labelsFor(ctx.org).issue.one.toLowerCase();
  return (
    <button type="button" className="pickit" aria-pressed={on} disabled={busy} onClick={flip}
      title={on ? "Take it off today's list" : issue ? "Put it on today's list" : `Raise an ${what} on this and put it on today's list`}>
      {on ? '✓ Picked' : 'Pick it'}
    </button>
  );
}
