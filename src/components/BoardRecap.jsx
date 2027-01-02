import React, { useCallback, useEffect, useState } from 'react';
import { boardCall, subscribeBoard } from '../lib/api.js';
import { fmtDay } from '../lib/dates.js';
import { SendProposals } from './Brainstorm.jsx';
import { labelsFor } from '../lib/itemCore.js';
import { ranStep } from '../lib/blockSteps.js';
import './workshop.css';

/*
 * A session's ideas, for "What came out of it" (R11.26): In, Still to talk
 * about, and Out, most votes first, and the values it named. It prints on a
 * page of its own and goes on to proposals.
 */
const GROUPS = [['in', 'In'], ['talk', 'Still to talk about'], ['out', 'Out']];
const groupOf = (c) => (c.state === 'no' ? 'out' : c.state);
const titleOf = (c) => c.title || c.notes?.[0] || '';
// A category of one idea still shows the idea, under its name.
const subsOf = (c) => (c.notes ?? []).filter((n) => n !== titleOf(c));
const votesOf = (c) => (c.votes === null ? '' : `${c.votes} ${c.votes === 1 ? 'vote' : 'votes'}`);

/** All three, empty or not: what was left out is part of what was decided. */
export const recapGroups = (cards) => GROUPS.map(([key, name]) => ({ key, name, list: cards.filter((c) => groupOf(c) === key) }));

export default function BoardRecap({ ctx, iteration, onFound = null }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const id = iteration?.id;
  const read = useCallback(async () => {
    const d = await boardCall('board_recap', { p_iteration: id }).catch(() => null);
    setData(d);
    onFound?.(!!d?.cards?.length);
    return d;
  }, [id]);
  useEffect(() => {
    if (!id) return undefined;
    read();
    return subscribeBoard(ctx.org.id, () => { read(); });
  }, [id, ctx.org.id, read]);

  if (!data?.cards?.length) return null;
  const { board, cards, about, sent, lead } = data;
  // The values, only for a session that named them; the board is shared with sessions that didn't.
  const values = ranStep(ctx, iteration, 'values') ? data.values ?? [] : null;
  const valueWord = (labelsFor(ctx.org).value?.many ?? 'values').toLowerCase();
  const act = async (fn, args = {}) => {
    try {
      const out = await boardCall(fn, { b: board.id, ...args });
      await read();
      setErr('');
      return out ?? true;
    } catch (e) { setErr(e.message); return false; }
  };
  const groups = recapGroups(cards);

  return (
    <div className="wb boardrecap">
      {groups.map((g) => (
        <section key={g.key}>
          <h5 className="wb-h">{g.name} · {g.list.length}</h5>
          <ul className="wb-plain">
            {!g.list.length && <li className="meta">None</li>}
            {g.list.map((c) => (
              <li key={c.id} className="wb-pick">
                {c.votes !== null && <span className="wb-count"><b>{c.votes}</b> {c.votes === 1 ? 'vote' : 'votes'}</span>}
                <div className="wb-grow">
                  <span>{titleOf(c)}</span>
                  {subsOf(c).length > 0 && <ul className="wb-sub">{subsOf(c).map((n, i) => <li key={i}>{n}</li>)}</ul>}
                  {sent.some((s) => s.card === c.id) && <span className="wb-tag">{sent.some((s) => s.card === c.id && !s.marked) ? 'Sent as a proposal' : 'Marked on its proposal'}</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {values && (
        <section>
          <h5 className="wb-h">The {valueWord} named · {values.length}</h5>
          <ul className="wb-plain">
            {!values.length && <li className="meta">None</li>}
            {values.map((v) => <li key={v.name} className="wb-pick"><div className="wb-grow"><b>{v.name}</b><ul className="wb-sub">{v.behaviors.map((t) => <li key={t}>{t}</li>)}</ul></div></li>)}
          </ul>
        </section>
      )}
      <div className="wb-row">
        <button type="button" className="btn ghost small" onClick={() => printRecap(ctx, iteration, about, groups, values && { word: valueWord, list: values })}>Print</button>
      </div>
      {lead && !ctx.readOnly && (
        <SendProposals ctx={ctx} board={board} about={about} act={act} sent={sent} word="Move into proposals for voting"
          cards={groups.flatMap((g) => g.list)} ticked={new Set(cards.filter((c) => c.state === 'in').map((c) => c.id))}
          label={(c) => `${titleOf(c)} (${groupOf(c) === 'in' ? 'In' : groupOf(c) === 'out' ? 'Out' : 'Talk'}${c.votes === null ? '' : `, ${votesOf(c)}`})`} />
      )}
      {err && <p className="milesErr" role="alert">{err}</p>}
    </div>
  );
}

const nameOf = (ctx, it) => (ctx.allSystems ?? ctx.systems ?? []).find((s) => s.id === it.system_category_id)?.name
  ?? (ctx.allRituals ?? ctx.rituals ?? []).find((r) => r.id === it.ritual_id)?.name ?? 'Session';

/** A page of its own, like the handout: nothing of the app on it. */
export function recapPage(ctx, iteration, about, groups, values = null) {
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const name = nameOf(ctx, iteration);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(ctx.org.name)}: ${esc(name)}</title>
<style>
  body{margin:0;background:#f4f5f3;color:#151A18;font-family:Georgia,'Times New Roman',serif;line-height:1.5}
  .sheet{max-width:760px;margin:20px auto;background:#fff;padding:32px clamp(16px,5vw,48px);overflow-wrap:anywhere}
  h1{font-size:26px;margin:0}
  .sub{font-family:system-ui,sans-serif;font-size:12px;color:#5F6C67;margin-top:4px}
  h2{font-size:17px;margin:24px 0 8px;border-bottom:1px solid #999;padding-bottom:3px}
  ul.ideas{list-style:none;margin:0;padding:0}
  ul.ideas>li{display:flex;gap:14px;padding:7px 0;border-bottom:1px dotted #c9cfcb;break-inside:avoid}
  .n{flex:0 0 4.5em;font-family:system-ui,sans-serif;font-size:12px;font-weight:700}
  .sheet li ul{margin:3px 0 0;padding-left:18px;font-size:14px}
  .toolbar{max-width:760px;margin:16px auto 0;text-align:right}
  .toolbar button{font:13px system-ui,sans-serif;padding:8px 14px;border:1px solid #D4DAD6;border-radius:4px;background:#fff;cursor:pointer}
  @media print{body{background:#fff}.toolbar{display:none}.sheet{margin:0;padding:0;max-width:none}@page{margin:16mm}}
</style></head>
<body>
<div class="toolbar"><button onclick="window.print()">Print or save as PDF</button></div>
<div class="sheet">
  <h1>${esc(name)}</h1>
  <div class="sub">${esc(ctx.org.name)} · ${esc(fmtDay(iteration.held_at ?? new Date().toISOString()))}${about?.name ? ` · About ${esc(about.name)}` : ''}</div>
  ${groups.map((g) => `<h2>${g.name}</h2><ul class="ideas">${g.list.length ? '' : '<li>None</li>'}${g.list.map((c) => `<li>${c.votes === null ? '' : `<span class="n">${votesOf(c)}</span>`}<div>${esc(titleOf(c))}${subsOf(c).length ? `<ul>${subsOf(c).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div></li>`).join('')}</ul>`).join('')}
  ${values ? `<h2>The ${esc(values.word)} named</h2><ul class="ideas">${values.list.length ? values.list.map((v) => `<li><div>${esc(v.name)}<ul>${v.behaviors.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div></li>`).join('') : '<li>None</li>'}</ul>` : ''}
</div>
</body></html>`;
}

function printRecap(ctx, iteration, about, groups, values) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(recapPage(ctx, iteration, about, groups, values));
  w.document.close();
}
