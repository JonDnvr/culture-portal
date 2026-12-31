import React from 'react';
import PersonPicker from './PersonPicker.jsx';
import OwnerField, { hasOwner } from './OwnerField.jsx';
import { CheckOption, N } from './ui.jsx';
import { labelsFor, aAn, tomorrow } from '../lib/itemCore.js';

/** Everyone who can own something, by name. */
export function ownerChoices(ctx) {
  return [...(ctx.people ?? [])].filter((p) => p.in_org !== false && p.user_id)
    .sort((a, b) => String(a.display_name).localeCompare(String(b.display_name)));
}

/**
 * The behaviors used while solving it: none, one or more. They count as
 * practiced for whoever owns what they are on (person, team or organization).
 */
export function BehaviorPick({ ctx, value = [], onChange, label = null, note = null }) {
  const list = (ctx.behaviors ?? []).filter((b) => !b.archived);
  if (!list.length) return null;
  const term = ctx.term ?? { Many: 'Behaviors' };
  return (
    <div className="behaviorpick">
      <div className="fl">{label ?? `${term.Many} used while solving it, optional`}</div>
      <div className="tagrow">
        {list.map((b) => {
          const on = value.includes(b.id);
          return (
            <button key={b.id} type="button" className="pill" aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== b.id) : [...value, b.id])}>
              <N n={b.number} /> {b.title}
            </button>
          );
        })}
      </div>
      <p className="meta">{note ?? 'Pick none, one, or more. Each counts as practiced.'}</p>
    </div>
  );
}

/** The values that guided a decision (R11.4): none, one or more, on every form that makes one. */
export function ValuePick({ ctx, value = [], onChange }) {
  const list = ctx.values ?? [];
  if (!list.length) return null;
  return (
    <div className="valuepick" role="group" aria-label="Which values guided this?">
      <div className="fl">Which values guided this? Optional</div>
      <div className="tagrow">
        {list.map((v) => {
          const on = value.includes(v.id);
          return <button key={v.id} type="button" className="pill value" aria-pressed={on} title={v.description || undefined} onClick={() => onChange(on ? value.filter((x) => x !== v.id) : [...value, v.id])}>{v.name}</button>;
        })}
      </div>
    </div>
  );
}

/** An optional date to come back to a decision (R11.3): on every form that makes one. */
export function CheckDate({ id, value, onChange }) {
  return (
    <div className="checkdate">
      <label className="fl" htmlFor={id}>A date to check if it worked, optional</label>
      <input id={id} type="date" className="field" min={tomorrow()} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      <span className="meta">That day you're asked to keep it, adjust it, or undo it.</span>
    </div>
  );
}

/**
 * The two prompts every way of closing an issue shows: closing it, closing a
 * Decide Async round, and choosing a proposal. `d` is the decision
 * { on, title, check, values }, `a` the accountability { on, title, owner, due }.
 * `lockDecision` keeps the decision on: choosing a proposal is the decision.
 */
export function CloseOptions({ ctx, d, setD, a, setA, lockDecision = false, noDecision = false, idPrefix = 'close', b = null, setB = null }) {
  const labels = labelsFor(ctx.org);
  return (
    <div className="closeoptions">
      {!noDecision && <CheckOption on={d.on} set={(v) => setD({ ...d, on: lockDecision || v })} disabled={lockDecision}>Add a {labels.decision.one.toLowerCase()} that solves it</CheckOption>}
      {!noDecision && d.on && <input id={`${idPrefix}-d`} type="text" className="field" style={{ marginTop: 6 }} placeholder="What was decided" aria-label={labels.decision.one}
        value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} autoFocus={!lockDecision} />}
      {!noDecision && d.on && <ValuePick ctx={ctx} value={d.values ?? []} onChange={(values) => setD({ ...d, values })} />}
      {!noDecision && d.on && <CheckDate id={`${idPrefix}-check`} value={d.check} onChange={(check) => setD({ ...d, check })} />}
      <CheckOption on={a.on} set={(v) => setA({ ...a, on: v })}>Add {aAn(labels.commitment.one.toLowerCase())} toward it</CheckOption>
      {a.on && (
        <div className="tworow" style={{ marginTop: 6 }}>
          <input type="text" className="field" placeholder="Who does what" aria-label={labels.commitment.one} value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} />
          <OwnerField ctx={ctx} value={a.owner} onChange={(v) => setA({ ...a, owner: v })} />
          <input type="date" className="field" value={a.due} onChange={(e) => setA({ ...a, due: e.target.value })} aria-label="Due" />
        </div>
      )}
      {setB && (d.on || a.on || lockDecision) && <BehaviorPick ctx={ctx} value={b ?? []} onChange={setB} />}
    </div>
  );
}

/** What is missing before the options can be saved, or ''. */
export function closeOptionsError(ctx, d, a) {
  const labels = labelsFor(ctx.org);
  if (d.on && !d.title.trim()) return `Say what the ${labels.decision.one.toLowerCase()} is.`;
  if (a.on && (!a.title.trim() || !a.due)) return `Give the ${labels.commitment.one.toLowerCase()} a title and a date.`;
  if (a.on && !hasOwner(ctx, a.owner)) return `Choose an owner for the ${labels.commitment.one.toLowerCase()}.`;
  return '';
}
