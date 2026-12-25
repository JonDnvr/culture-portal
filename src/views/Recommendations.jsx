import React, { useCallback, useEffect, useState } from 'react';
import { BackLink, Loading, Tag, useToast } from '../components/ui.jsx';
import { MilesSaw, TurnDown } from '../components/MilesSaw.jsx';
import { listRecommendations, declineProposal } from '../lib/api.js';

const openProposals = (p) => window.dispatchEvent(new CustomEvent('cp-open', { detail: { kind: p.kind, id: p.record_id, action: 'proposals' } }));

/** Miles's recommendations (R11.11): what Miles raised or added to. Adopting happens on the record's own page. */
export default function RecommendationsPage({ ctx, onBack }) {
  const toast = useToast();
  const [list, setList] = useState(undefined);
  const [down, setDown] = useState(null);
  const load = useCallback(() => listRecommendations(ctx.org.id).then(setList).catch((e) => { toast(e.message); setList([]); }), [ctx.org.id]);
  useEffect(() => { load(); }, [load]);
  const word = { behavior: ctx.term?.One ?? 'Behavior', ritual: 'Ritual', system: 'System' };

  async function turnDown() {
    try { await declineProposal(down.id, down.reason); setDown(null); toast('Turned down.'); load(); } catch (e) { toast(e.message); }
  }

  const card = (p) => (
    <article key={p.id} className="panel milesrec">
      <div className="meta">
        {word[p.kind]} · <b>{p.record}</b>
        {p.state === 'chosen' && <Tag type="ritual">Adopted</Tag>}
        {p.state === 'not_chosen' && <Tag type="plain">{p.declined ? 'Turned down' : 'Not chosen'}</Tag>}
      </div>
      <h2>{p.short}</h2>
      <p className="meta">{p.miles ? 'Raised by Miles' : `Raised by ${p.by ?? 'someone'}, and Miles added to it`}</p>
      <p className="shellcommentbody">{p.body}</p>
      <MilesSaw seen={p.seen} />
      <div className="btnrow">
        <button type="button" className="btn small" onClick={() => openProposals(p)}>{p.state === 'open' && ctx.canEdit ? 'Open to adopt' : 'Open it'}</button>
        {p.state === 'open' && ctx.canEdit && down?.id !== p.id && <button type="button" className="btn ghost small" onClick={() => setDown({ id: p.id, reason: '' })}>Turn down</button>}
      </div>
      {down?.id === p.id && <TurnDown id={p.id} person={!p.miles} value={down.reason} onChange={(reason) => setDown({ ...down, reason })} onConfirm={turnDown} onCancel={() => setDown(null)} />}
    </article>
  );

  return (
    <section>
      <BackLink onClick={onBack}>Back</BackLink>
      <div className="dateline">From the last 90 days</div>
      <h1 className="pagetitle">Miles's recommendations</h1>
      <p className="lede">Changes worth looking at. Nothing changes until a champion or admin adopts one.</p>
      {list === undefined && <Loading page />}
      {list?.length === 0 && <p className="empty">Nothing to look over right now.</p>}
      {list?.map(card)}
    </section>
  );
}
