import React, { useEffect, useRef, useState } from 'react';
import { dismissNotice, isDismissed, listSessionPeople } from '../lib/api.js';
import { CLOSED, labelsFor } from '../lib/itemCore.js';

/**
 * One thing leads to the next (R11.3). Finishing an item or a session offers
 * to recognize the other people in it, in a small card that never blocks the
 * page. Closing the card with × closes it for good, here and on Home.
 */

/** Saved a change that finished an item: say so. NextStepHost decides whether there is anyone to thank. */
export const offerNext = (detail) => window.dispatchEvent(new CustomEvent('cp-next', { detail }));

const recognize = (seed) => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed } }));

/** What a recognition for finishing an item starts from: who, a title, and the behavior it used. The rest is theirs to write. */
export function thankSeed(item, who) {
  if (!item) return { recipientId: who };
  return {
    recipientId: who, title: `${item.kind === 'issue' ? 'Solved' : 'Finished'}: ${item.title}`.slice(0, 90),
    behaviorId: item.behavior_ids?.[0] ?? '', from: { kind: 'item', id: item.id }
  };
}

const active = (ctx, id) => id && id !== ctx.userId && (ctx.people ?? []).find((p) => p.user_id === id && p.in_org !== false && !p.inactive);

/** The other people an item involved, each with what they did, most involved first. */
export function peopleOn(ctx, item, extra = []) {
  const L = labelsFor(ctx.org);
  const out = new Map();
  const add = (id, did) => { if (active(ctx, id) && !out.has(id)) out.set(id, did); };
  for (const id of extra) add(id, 'proposed it');
  add(item.owner_id, item.kind === 'issue' ? 'solved it' : 'did it');
  for (const k of (ctx.items ?? []).filter((x) => x.parent_id === item.id && !x.is_draft)) {
    add(k.owner_id, k.kind === 'decision' ? 'decided it' : `took ${/^[aeiou]/i.test(L[k.kind]?.one ?? '') ? 'an' : 'a'} ${(L[k.kind]?.one ?? 'item').toLowerCase()}`);
  }
  if (item.kind === 'issue') add(item.created_by, 'raised it');
  return [...out].map(([id, did]) => ({ id, did }));
}

export function NextStepHost({ ctx }) {
  const [card, setCard] = useState(null);
  const ref = useRef(ctx);
  ref.current = ctx;
  useEffect(() => {
    const on = async (e) => {
      const c = ref.current;
      const d = e.detail ?? {};
      try {
        if (d.item) {
          // Only the moment it finishes, not a later edit of something already closed.
          const was = (c.items ?? []).find((x) => x.id === d.item.id);
          if (!d.chosen && was && CLOSED.has(was.state)) return;
          if (d.item.is_draft || d.item.level === 'private') return;
          const key = `thank:item:${d.item.id}`;
          if (await isDismissed(key)) return;
          // The decision and action item just added under it are in the lists a moment later.
          await new Promise((r) => { setTimeout(r, 900); });
          const people = peopleOn(ref.current, d.item, d.people);
          if (people.length) setCard({ key, item: d.item, people, title: `${d.item.kind === 'issue' ? 'Solved' : 'Done'}: ${d.item.title}` });
        } else if (d.session) {
          const key = `thank:session:${d.session.id}`;
          if (await isDismissed(key)) return;
          const room = await listSessionPeople(d.session.id);
          const people = room.filter((p) => ['present', 'late', 'early'].includes(p.status) && active(c, p.user_id)).map((p) => ({ id: p.user_id, did: '' }));
          if (people.length) setCard({ key, session: d.session, people, title: `${d.session.name} is done` });
        }
      } catch { /* an offer, never an error */ }
    };
    window.addEventListener('cp-next', on);
    return () => window.removeEventListener('cp-next', on);
  }, []);
  if (!card) return null;
  const go = (id) => {
    setCard(null);
    recognize(card.item ? thankSeed(card.item, id) : { recipientId: id ?? '', from: { kind: 'iteration', id: card.session.id } });
  };
  const close = () => { setCard(null); dismissNotice(card.key).then(() => window.dispatchEvent(new Event('cp-week'))).catch(() => {}); };
  const name = (id) => (ctx.people ?? []).find((p) => p.user_id === id)?.display_name ?? 'Someone';
  return (
    <aside className="nextstep" role="status" aria-label="Next step">
      <button type="button" className="dismissx" aria-label="Close, and don't show this again" title="Don't show this again" onClick={close}>×</button>
      <b>{card.title}</b>
      <span className="meta">Did someone make it happen? Say so while it's fresh.</span>
      <div className="btnrow">
        {card.people.slice(0, 3).map((p, i) => (
          <button key={p.id} type="button" className={`btn small${i ? ' ghost' : ''}`} onClick={() => go(p.id)}>Recognize {name(p.id)}{p.did ? <span className="nextdid">, who {p.did}</span> : ''}</button>
        ))}
        <button type="button" className="xlink" onClick={() => go('')}>Someone else</button>
      </div>
    </aside>
  );
}
