/**
 * Packages (R11.12): the ready-made systems, offered in steps. What is in each
 * one, what a change does and when the next stage is ready are all worked out
 * in the database (rollout_status, rollout_preview); this only shows them.
 */
import React, { useEffect, useState } from 'react';
import { Modal, Switch, CheckOption, Tag, useToast, confirmAction } from '../components/ui.jsx';
import { RhythmForm } from '../components/lazy.jsx';
import { getRollout, previewRollout, setRollout, snoozeRollout, setPackagesOffered, listPackages } from '../lib/api.js';
import { offFeatures } from '../lib/off.js';
import { BUNDLE } from '../../supabase/functions/_shared/bundles.js';

const PACES = [['faster', 'Faster'], ['steady', 'Steady'], ['slower', 'Slower'], ['hold', 'On hold']];
const championOf = (ctx) => ctx.people?.find((p) => p.role === 'champion')?.display_name ?? 'your culture champion';
const weeksWord = (n) => `${n} ${n === 1 ? 'week' : 'weeks'}`;

/** Where the org is, and the two changes that ask first. */
export function useRollout(ctx) {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [ask, setAsk] = useState(null);           // what is being turned on: { name, stage?, addons? }
  const [schedule, setSchedule] = useState(null); // a system to set a rhythm up for, once it is on
  const load = () => getRollout(ctx.org.id).then(setStatus).catch((e) => toast(e.message));
  useEffect(() => { setStatus(null); load(); }, [ctx.org.id]);
  const change = async (fields, said) => {
    try {
      const { note, ...rest } = fields;
      await setRollout(ctx.org.id, rest);
      await ctx.refreshOrgs();   // Practice may have come on with it
      await ctx.reload();
      await load();
      if (said) toast(said);
      return true;
    } catch (e) { toast(e.message); return false; }
  };
  /** Asks before turning off or going back, naming what goes. */
  const takeOff = async ({ title, action, note, ...fields }) => {
    let p;
    try { p = await previewRollout(ctx.org.id, fields); } catch (e) { toast(e.message); return; }
    const hidden = [...p.hidden_systems, ...p.hidden_rituals];
    if (await confirmAction({ title, action, danger: false,
      body: [note, hidden.length ? `Hidden: ${hidden.join(', ')}.` : 'Nothing is hidden.', p.paused.length ? `These rhythms pause: ${p.paused.join(', ')}.` : '',
        'Sessions, awards, and your edits are kept.'].filter(Boolean).join(' ') })) await change(fields, 'Done.');
  };
  const dialogs = (
    <>
      {ask && <TurnOn ctx={ctx} ask={ask} also={ask.addons?.includes('define_culture') && !status.addons.includes('brainstorm')} onClose={() => setAsk(null)} onTurnOn={async (first) => {
        const { name, ...fields } = ask;
        const also = fields.addons?.includes('define_culture') && !status.addons.includes('brainstorm');
        if (!(await change(fields, also ? `${name} and Brainstorm are on.` : `${name} is on.`))) return;
        setAsk(null);
        if (first) setSchedule(first);
      }} />}
      {schedule && <RhythmForm ctx={ctx} presetSystemId={schedule} toast={toast} onClose={() => setSchedule(null)}
        onDone={async () => { setSchedule(null); await ctx.reload(); }} />}
    </>
  );
  return { status, load, change, takeOff, turnOn: setAsk, dialogs };
}

/** Before anything comes on: its systems, the rituals new and already there. */
function TurnOn({ ctx, ask, also, onClose, onTurnOn }) {
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { previewRollout(ctx.org.id, ask).then(setP).catch((e) => { toast(e.message); onClose(); }); }, []);
  const go = async (first) => { setBusy(true); await onTurnOn(first); setBusy(false); };
  return (
    <Modal title={`Turn on ${ask.name}`} onClose={onClose} asksOnLeave={false}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className={p?.systems.length ? 'btn ghost' : 'btn'} disabled={!p || busy} onClick={() => go(null)}>Turn on</button>
        {!!p?.systems.length && <button type="button" className="btn" disabled={busy} onClick={() => go(p.systems[0])}>Turn on and schedule</button>}
      </>}>
      {ask.note && <p>{ask.note}</p>}
      {also && <p>{ask.name} needs Brainstorm, so this turns Brainstorm on too.</p>}
      {!p ? <p className="quiet">Loading…</p> : (
        <>
          {p.systems.length > 0 && (
            <ul className="plainlist">
              {p.systems.map((s) => <li key={s.id ?? s.key}><b>{s.name}</b>{s.about && <span className="meta"> · {s.about}</span>}</li>)}
            </ul>
          )}
          {p.new.length > 0 && <p><b>New rituals:</b> {p.new.join(', ')}</p>}
          {p.kept.length > 0 && <p><b>You already have:</b> {p.kept.join(', ')}. Kept as they are, with your edits.</p>}
          <p className="meta">Nothing is scheduled or emailed until you set up a rhythm.</p>
        </>
      )}
    </Modal>
  );
}

/** "Ready for stage 2?", on the tab and on Home. */
function Ready({ ctx, status, rollout }) {
  const toast = useToast();
  const next = status.packages.find((p) => p.kind === 'level' && p.level === status.ready);
  if (!next) return null;
  const notNow = () => snoozeRollout(ctx.org.id).then(rollout.load).catch((e) => toast(e.message));
  return (
    <div className="panel readycard">
      <h3>Ready for stage {next.level}?</h3>
      <p>You've practiced in {weeksWord(status.weeks)} at this stage. Next is {next.name}: {next.about}</p>
      {ctx.canEdit ? (
        <div className="btnrow">
          <button type="button" className="btn small" onClick={() => rollout.turnOn({ name: next.name, stage: next.level })}>See what it adds</button>
          <button type="button" className="btn ghost small" onClick={notNow}>Not now</button>
        </div>
      ) : <p className="meta">Ask {championOf(ctx)} to turn it on.</p>}
    </div>
  );
}

/** Home's copy of that card, for whoever can change the stage. */
export function ReadyHome({ ctx }) {
  const rollout = useRollout(ctx);
  return (
    <>
      {rollout.status?.ready && <Ready ctx={ctx} status={rollout.status} rollout={rollout} />}
      {rollout.dialogs}
    </>
  );
}

let known = null;
/** What a held system or ritual says where Restore would be: its package, with the way there. */
export function HeldNote({ ctx, system, ritual }) {
  const [all, setAll] = useState(null);
  useEffect(() => { (known ??= listPackages().catch(() => { known = null; return []; })).then(setAll); }, []);
  // A ritual is held with the system it sits on.
  const key = system ?? (ritual.seeded_from === 'brainstorm' && ritual.filter === 'workshop_board' ? 'brainstorm' : null) ?? (ctx.allSystems ?? []).find((s) => s.held_by_package && (ritual.ritual_systems ?? []).some((x) => x.system_category_id === s.id))?.seeded_from;
  const pkg = all?.find((p) => p.systems.includes(key));
  const off = offFeatures(ctx.off).find((f) => f.systems?.includes(key));
  return (
    <span className="meta heldnote">
      {off?.how === 'plan' ? `Off. Included in the ${BUNDLE[off.plan].name} plan. ` : pkg ? `Off. In the ${pkg.name} package. ` : 'Off. '}
      {off && ctx.canLead
        ? <button type="button" className="xlink" onClick={() => ctx.openOff(off.key)}>{ctx.canEdit ? 'Turn it on' : `Ask ${championOf(ctx)} to turn it on`}</button>
        : ctx.canEdit ? <button type="button" className="xlink" onClick={() => ctx.openList('packages')}>Packages</button>
          : `Ask ${championOf(ctx)} to turn it on.`}
    </span>
  );
}

export default function Packages({ ctx }) {
  const rollout = useRollout(ctx);
  const toast = useToast();
  const { status, change, takeOff, turnOn } = rollout;
  if (!status) return <p className="quiet">Loading…</p>;
  const { stage, pace, weeks, needed, packages } = status;
  const shown = packages.filter((p) => p.offered || p.on || ctx.isSuper);
  const levels = packages.filter((p) => p.kind === 'level');
  const addons = shown.filter((p) => p.kind === 'addon');
  /** Why the stage can't move up to p: a level on the way that isn't offered or needs Execute. */
  const blocked = (p) => levels.some((x) => x.level > stage && x.level <= p.level && (x.needs_execute || !x.offered));
  // Build your culture is offered with Brainstorm, and needs it while on.
  const offer = (key, on) => setPackagesOffered(ctx.org.id, packages.filter((p) => (p.key === key ? on : p.offered && !(key === 'brainstorm' && !on && p.key === 'define_culture'))).map((p) => p.key))
    .then(rollout.load).catch((e) => toast(e.message));
  const offeredBox = (p) => ctx.isSuper && p.key !== 'start' && <CheckOption on={p.offered} set={(v) => offer(p.key, v)}>Offered to this organization</CheckOption>;

  const turnOff = (p) => {
    const both = p.key === 'brainstorm' && status.addons.includes('define_culture');
    const gone = both ? ['brainstorm', 'define_culture'] : [p.key];
    return takeOff({ addons: status.addons.filter((k) => !gone.includes(k)), title: both ? 'Turn off Brainstorm and Build your culture?' : `Turn off ${p.name}?`,
      note: both ? 'Build your culture needs Brainstorm, so both go off.' : null, action: 'Turn off' });
  };

  return (
    <section className="packages">
      <div className="sectionhead"><h2>Packages</h2></div>
      <p className="meta">Turn on what your team is ready for. Turning one off keeps its history.</p>

      <div className="panel">
        <h3>Stage {stage} of {levels.length}: {levels[stage - 1]?.name}</h3>
        <ol className="stages">
          {levels.map((p) => (
            <li key={p.key} className={p.level < stage ? 'done' : undefined} aria-current={p.level === stage ? 'step' : undefined}>
              {p.level < stage ? <><span aria-hidden="true">✓</span><span className="srword">Done:</span></> : `${p.level}.`} {p.name}
            </li>
          ))}
        </ol>
        {stage === levels.length ? <p className="meta">All four stages are on.</p> : (
          <>
            <p className="sublabel">Pace</p>
            <div className="tagrow" role="group" aria-label="Pace">
              {PACES.map(([v, t]) => <button key={v} type="button" className="pill" aria-pressed={pace === v} onClick={() => change({ pace: v })}>{t}</button>)}
            </div>
            <p className="meta">{needed ? `Suggests the next stage after ${weeksWord(needed)} of practice. You've practiced in ${weeks} so far.` : 'No suggestions until you pick a pace.'}</p>
          </>
        )}
      </div>

      {status.ready && <Ready ctx={ctx} status={status} rollout={rollout} />}

      <h3>Levels</h3>
      <div className="rowlist">
        {levels.filter((p) => shown.includes(p)).map((p) => (
          <div key={p.key} className="row">
            <div>
              <div className="t">{p.level}. {p.name} <Tag type={p.on ? 'live' : 'plain'}>{p.on ? 'On' : p.level === stage + 1 ? 'Next' : 'Later'}</Tag>{p.needs_execute && <> <Tag type="warn">Needs Execute</Tag></>}{p.bundle && <> <Tag type="plain">{p.bundle} plan</Tag></>}</div>
              <div className="s">{p.about}</div>
              {offeredBox(p)}
            </div>
            {p.level > stage && <button type="button" className="btn small" disabled={blocked(p) || !!p.bundle} onClick={() => turnOn({ name: p.name, stage: p.level })}>Move to this stage</button>}
            {p.level < stage && <button type="button" className="btn ghost small" onClick={() => takeOff({ stage: p.level, title: `Go back to stage ${p.level}, ${p.name}?`, action: 'Go back' })}>Go back to this stage</button>}
          </div>
        ))}
      </div>

      <h3>Add-ons</h3>
      <div className="rowlist">
        {addons.map((p) => (
          <div key={p.key} className="row addon">
            <div>
              <Switch on={p.on} disabled={!p.on && (p.needs_execute || !p.offered || !!p.bundle)} title={p.name}
                set={(v) => (v ? turnOn({ name: p.name, addons: [...status.addons, p.key] })
                  : turnOff(p))}>
                {p.about}{p.needs_execute ? ' Needs Execute.' : ''}{p.bundle ? ` Comes with the ${p.bundle} plan.` : ''}
              </Switch>
              {p.key === 'define_culture' && status.launch_held && <p className="meta">Launch your culture is included with any annual plan, or with Complete.</p>}
              {offeredBox(p)}
            </div>
          </div>
        ))}
      </div>
      {rollout.dialogs}
    </section>
  );
}
