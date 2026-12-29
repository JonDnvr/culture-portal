/** A feature that is off (R11.23): what it is, what it includes and the way to turn it on. */
import React, { useState } from 'react';
import { Modal, useToast } from '../components/ui.jsx';
import { useRollout } from './Packages.jsx';
import { askFeature } from '../lib/api.js';
import { FEATURE, offFeatures, wayOn, change, priceLine, includes, featureFor, VIEW_ONLY, SWITCHED_OFF, CONTACT_HORIZON, askWho, PRACTICE_LINE } from '../lib/off.js';
import { labelsFor } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';

const who = (ctx) => ({ canLead: ctx.canLead, canSwitch: ctx.canEdit, canBuy: ctx.isSuper || ['champion', 'owner'].includes(ctx.role) });
const championOf = (ctx) => ctx.people?.find((p) => p.role === 'champion')?.display_name ?? 'your culture champion';

/** Who to ask about something only Horizon Line's switch, or the champion, can change. */
export function AskLine({ ctx }) {
  const { who, email } = askWho(ctx);
  if (who === 'super') return <p>Turn it on in <button type="button" className="xlink" onClick={() => ctx.goto('admin', { tab: 'billing' })}>Admin, Plan and billing</button>.</p>;
  if (who === 'choose') return <p>Choose a plan in <button type="button" className="xlink" onClick={() => ctx.goto('admin', { tab: 'billing' })}>Admin, Plan and billing</button> to turn this on.</p>;
  if (who === 'horizon') return <p>{CONTACT_HORIZON}</p>;
  return <p>Request access from your culture champion{email ? <>: <a href={`mailto:${email}`}>{email}</a></> : ''}.</p>;
}

/** The button, and the line under it. */
export function TurnItOn({ ctx, feature, rollout, onDone }) {
  const toast = useToast();
  const [asked, setAsked] = useState(null);
  const s = ctx.off;
  const way = wayOn(feature, who(ctx));
  if (!way) return null;
  if (way === 'horizon') return <AskLine ctx={ctx} />;
  const at = asked ?? s.asked?.[feature.key];
  const turnOn = () => {
    const p = rollout.status?.packages.find((x) => x.key === feature.pkg);
    if (!p) return;
    const note = 'Your bill doesn’t change.';
    rollout.turnOn(p.kind === 'level'
      ? { name: p.name, stage: Math.max(p.level, rollout.status.stage), note }
      : { name: p.name, addons: [...rollout.status.addons, p.key], note });
  };
  const see = () => {
    window.__cpPlanPick = change(s, feature);
    onDone?.();
    ctx.goto('admin', { tab: 'billing' });
  };
  const ask = () => askFeature(ctx.org.id, feature.key).then(setAsked).catch((e) => toast(e.message));
  return (
    <>
      {feature.how === 'switch' && <p>Your plan includes this. Your bill doesn’t change.</p>}
      {feature.how === 'plan' && <p>{priceLine(s, feature)}</p>}
      <div className="btnrow">
        {way === 'on' && <button type="button" className="btn small" disabled={!rollout.status} onClick={turnOn}>Turn on {feature.name}</button>}
        {way === 'see' && <button type="button" className="btn small" onClick={see}>See the change</button>}
        {way === 'see' && <a className="xlink" href="/pricing" target="_blank" rel="noreferrer">What each plan includes</a>}
        {way === 'ask' && (at
          ? <span className="meta">Asked on {fmtDay(at)}</span>
          : <button type="button" className="btn small" onClick={ask}>Ask {championOf(ctx)} to turn it on</button>)}
      </div>
    </>
  );
}

/** Execute in the organization's own words. */
function featureLine(ctx, f) {
  if (f.key !== 'execute') return f.line;
  const l = labelsFor(ctx.org);
  const many = (k) => l[k].many.toLowerCase();
  return `Work organized by ${l.theme.one.toLowerCase()}: ${many('rock')}, ${many('measure')}, ${many('issue')}, and ${many('decision')}.`;
}

/** At the top of a page that is off and still holds their work. */
export function OffIntro({ ctx, featureKey }) {
  const rollout = useRollout(ctx);
  const practice = featureKey === 'practice';
  const feature = practice ? null : find(ctx, featureKey);
  const name = practice ? 'Practice' : FEATURE[featureKey].name;
  return (
    <div className="panel offintro">
      <h3>{name} <span className="tag">Off</span></h3>
      <p>{practice ? PRACTICE_LINE : featureLine(ctx, FEATURE[featureKey])} Nothing was deleted. You can open everything here, view only.</p>
      {practice ? ctx.canLead && <AskLine ctx={ctx} /> : feature && <TurnItOn ctx={ctx} feature={feature} rollout={rollout} />}
      {rollout.dialogs}
    </div>
  );
}

/** Practice switched off with nothing in it: leaders and up are told what it covers. */
export function PracticeOff({ ctx }) {
  if (!ctx.canLead) return null;
  return (
    <div className="panel offintro">
      <h3>Teams, Calendar, Playbook, and Rhythms <span className="tag">Off</span></h3>
      <p>Practice is where teams get their own page, sessions go on a calendar, rituals and systems sit in a playbook, and rhythms repeat them. This Week keeps working.</p>
      <AskLine ctx={ctx} />
    </div>
  );
}

function Body({ ctx, feature, rollout, onDone }) {
  return (
    <>
      <p>{featureLine(ctx, feature)}</p>
      {feature.how === 'horizon' ? null : <><p className="sublabel">What the {feature.rank === 4 ? 'Complete' : feature.rank === 3 ? 'Execute' : 'Practice'} plan includes</p>
      <ul>{includes(feature).map((x) => <li key={x}>{x}</li>)}</ul></>}
      <TurnItOn ctx={ctx} feature={feature} rollout={rollout} onDone={onDone} />
    </>
  );
}

const find = (ctx, key) => offFeatures(ctx.off).find((f) => f.key === key);

export function OffModal({ ctx, featureKey, onClose }) {
  // Held here, so "Turn on and schedule" survives the feature coming on.
  const rollout = useRollout(ctx);
  const feature = find(ctx, featureKey);
  return (
    <>
    <Modal title={`${FEATURE[featureKey]?.name ?? 'Feature'}${feature ? ' is off' : ' is on'}`} onClose={onClose} asksOnLeave={false}
      footer={<button type="button" className="btn ghost" onClick={onClose}>Close</button>}>
      {feature ? <Body ctx={ctx} feature={feature} rollout={rollout} onDone={onClose} /> : <p>It’s on.</p>}
    </Modal>
    {rollout.dialogs}
    </>
  );
}

/** A whole page for one, such as Execute. */
export default function OffPage({ ctx, featureKey }) {
  const rollout = useRollout(ctx);
  const feature = find(ctx, featureKey);
  if (!feature) return null;
  return (
    <>
      <div className="detailhead"><h1 className="pagetitle">{feature.name} <span className="tag">Off</span></h1></div>
      <div className="panel"><Body ctx={ctx} feature={feature} rollout={rollout} /></div>
      {rollout.dialogs}
    </>
  );
}

/** The short "Off" group on Practice: leaders and up. */
export function OffGroup({ ctx }) {
  const list = ctx.canLead ? offFeatures(ctx.off).filter((f) => f.key !== 'execute') : [];
  if (!list.length) return null;
  return (
    <div className="offgroup" role="group" aria-labelledby="offgroup-h">
      <h3 id="offgroup-h">Off</h3>
      <div className="tagrow">
        {list.map((f) => <button key={f.key} type="button" className="pill" onClick={() => ctx.openOff(f.key)}>{f.name}<span className="srword">, off</span></button>)}
      </div>
    </div>
  );
}

/** Above a record that is view only, with the way to turn its feature on. */
export function ViewOnlyBar({ ctx, kind, id }) {
  if (!ctx.viewOnly?.(kind, id)) return null;
  const key = featureFor(ctx, kind, id);
  const execKind = ['item', 'theme', 'measure', 'execute'].includes(kind);
  const switched = !execKind && ctx.off?.practice_view && !ctx.off?.no_plan;
  const horizon = switched || (execKind && ctx.off?.execute_switched);
  const feature = !horizon && offFeatures(ctx.off).find((f) => f.key === key);
  const on = feature && ctx.canLead;
  return (
    <div className="notice infonotice cardline viewonlybar" role="status">
      <span>{horizon || feature?.how === 'switch' ? SWITCHED_OFF : VIEW_ONLY}</span>
      {horizon && <AskLine ctx={ctx} />}
      {on && <button type="button" className="btn small" onClick={() => ctx.openOff(key)}>Turn on {FEATURE[key].name}</button>}
    </div>
  );
}
