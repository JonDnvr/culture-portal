import React, { useState, lazy, Suspense } from 'react';
import { ItemHead, BNum, Tag, useToast, confirmAction, Box } from './ui.jsx';
import { SocialBar, Activity, canProposeOn } from './Activity.jsx';
import { Proposals } from './Proposals.jsx';
import { AskButton } from './DecideAsync.jsx';
import { RecordSide, Ties, useSharedRecord } from './RecordShell.jsx';
import Section from './Section.jsx';
import { IdeaOpener } from './Ideas.jsx';
import BehaviorOwner from './BehaviorOwner.jsx';
import { publishBehavior, publishBehaviorChange, publishRitualChange, finishPracticeChange, deleteBehavior, updateBehavior } from '../lib/api.js';
import { FIELD_NAMES, BEHAVIOR_KEYS } from '../../supabase/functions/_shared/importLayout.js';
import { fmtDay } from '../lib/dates.js';
import { isDraftText } from '../lib/drafts.js';
const BehaviorForm = lazy(() => import('../views/Behavior.jsx').then((m) => ({ default: m.BehaviorForm })));

/**
 * A behavior on the thread (R10.7 phase 4): the same Proposals and Activity as
 * every record, plus what only a behavior has: changes and new behaviors an
 * admin adopted and has yet to publish, and where it was seen in action.
 */

/** Adopted changes waiting to be published (admins only). */
function ChangesWaiting({ ctx, rec, reload }) {
  const toast = useToast();
  const [keep, setKeep] = useState(false);
  const list = rec?.changes ?? [];
  if (!list.length) return null;
  const draft = isDraftText(ctx.org, (ctx.behaviors ?? []).find((b) => b.id === rec.id));
  async function go(c, discard) {
    try { await publishBehaviorChange(c.id, discard, draft && keep ? rec.id : null); toast(discard ? 'Change dropped.' : 'Published. The old wording stays in the history.'); await ctx.reload?.(); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <>
      {list.map((c) => (
        <div key={c.id} className="behaviorbanner" role="status">
          <h4>{c.fields ? 'Change' : 'Adopted change'}, waiting to be published</h4>
          {c.fields ? <ImportedFields ctx={ctx} f={c.fields} /> : <><p><b>{c.title}</b></p><p>{c.description}</p></>}
          {c.source && <p className="impsource">“{c.source}”</p>}
          <p className="meta">{c.fields ? `From a document or your own AI, added by ${c.name ?? 'someone'} ${fmtDay(c.at)}` : `Proposed by ${c.name ?? 'someone'} · adopted ${fmtDay(c.at)}`}. Nobody sees it until you publish.</p>
          {draft && (!c.fields || c.fields.title || c.fields.description) && <label className="checkline"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>Keep as draft</span></label>}
          <div className="btnrow">
            <button className="btn small" onClick={() => go(c, false)}>Publish the change</button>
            <button className="btn ghost small" onClick={() => go(c, true)}>Drop it</button>
          </div>
        </div>
      ))}
    </>
  );
}

/** The fields a draft or a waiting change carries, named; blanks are left out. */
function ImportedFields({ ctx, f }) {
  const show = (v) => (Array.isArray(v) ? <ul>{v.map((x, i) => <li key={i}>{x}</li>)}</ul> : <span>{v}</span>);
  const names = { ...FIELD_NAMES };
  const vals = f.value_ids?.map((id) => ctx.values?.find((v) => v.id === id)?.name).filter(Boolean);
  return (
    <dl className="impfields">
      {[...BEHAVIOR_KEYS.map((k) => [k, f[k]]), ['values', vals?.join(', ')], ['categories', f.categories?.join(', ')]]
        .filter(([, v]) => v?.length > 0)
        .map(([k, v]) => <React.Fragment key={k}><dt>{names[k]}</dt><dd>{show(v)}</dd></React.Fragment>)}
    </dl>
  );
}

/** Comments anywhere that were tagged with this behavior. */
function SeenInAction({ ctx, rec }) {
  const list = rec?.seen ?? [];
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 5);
  const open = (c) => (c.kind === 'item' ? window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: c.record_id } })) : ctx.openRecord?.(c.kind, c.record_id));
  return (
    <Section k="behavior.seen" title={`Seen in action (${list.length})`}>
      <div className="shellrels">
        {shown.map((c) => (
          <button key={c.id} type="button" className="shellrel" onClick={() => open(c)}>
            <span className="kindword">{c.name ?? 'Someone'}</span>
            <span className="t">{c.body}</span>
            <span className="meta">{[c.title, fmtDay(c.at)].filter(Boolean).join(' · ')}</span>
          </button>
        ))}
      </div>
      {list.length > 5 && <button type="button" className="xlink" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </Section>
  );
}

/** The thread under a behavior's page: social bar, changes waiting, proposals, seen in action, activity. */
export function BehaviorThread({ ctx, b, head = null, intro = null, guide = null, after = null, recent = null, tags = null }) {
  const [rec, reload] = useSharedRecord('behavior', b.id);
  if (!rec) return <>{head?.(null)}{intro}{guide?.(null, reload)}{recent}{after}</>;
  return (
    <>
    {head?.(<AskButton ctx={ctx} rec={rec} reload={reload} />)}
    <div className="recordshell">
      {intro}
      <IdeaOpener ctx={ctx} b={b} rec={rec} reload={reload} />
      {guide?.(rec, reload)}
      <ChangesWaiting ctx={ctx} rec={rec} reload={reload} />
      <Proposals ctx={ctx} rec={rec} reload={reload} />
      <SocialBar ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} canLead={ctx.canLead} />
      <div className="threadcols">
        <div className="threadmain">
          <Activity ctx={ctx} rec={rec} reload={reload} canPropose={canProposeOn(ctx, rec)} />
          <SeenInAction ctx={ctx} rec={rec} />
          {recent}
          {after}
        </div>
        <RecordSide ctx={ctx} rec={rec} reload={reload}
          details={<><Box title="Details"><BehaviorOwner ctx={ctx} b={b} /></Box>
            <Box title="Tied to">{tags && <div className="tagrow">{tags}</div>}<Ties ctx={ctx} rec={rec} only={['behavior', 'theme', 'team', 'rock', 'measure', 'ritual', 'purpose', 'vision']} /></Box></>} />
      </div>
    </div>
    </>
  );
}

/** A behavior adopted from a proposal, not yet published: admins see it, members don't. */
export function DraftBehavior({ ctx, b, children }) {
  const toast = useToast();
  const { term, goto, reload } = ctx;
  async function publish() {
    try { await publishBehavior(b.id); toast(`Published. Everyone sees this ${term.one} now.`); await reload(); } catch (e) { toast(e.message); }
  }
  async function discard() {
    if (!(await confirmAction({ title: `Discard this unpublished ${term.one}?`, body: b.proposal_id ? 'Nothing is lost from the proposal it came from.' : 'The document it came from is not kept here, so you would start again.', action: 'Discard' }))) return;
    try { await deleteBehavior(b.id); toast('Discarded.'); await reload(); goto('clarity'); } catch (e) { toast(e.message); }
  }
  const [editing, setEditing] = useState(false);
  return (
    <>
      {editing && (
        <Suspense fallback={null}>
          <BehaviorForm behavior={b} title={`Edit unpublished ${term.one}`} term={term} values={ctx.values} categories={ctx.categories} toast={toast} wide
            onClose={() => setEditing(false)}
            onSave={async (fields) => { await updateBehavior(b.id, fields); toast('Saved. Not published yet.'); setEditing(false); await reload(); }} />
        </Suspense>
      )}
      <ItemHead back={() => goto('clarity')} backLabel="Back to Name" marker={`${term.One}, not published yet`}
        title={<><BNum n={b.number} /> {b.title}</>}
        pills={<Tag type="warn">{b.proposal_id ? 'Not published yet, from a proposal' : 'Not published yet'}</Tag>}
        actions={ctx.canEdit && <>
          <button className="btn small" onClick={publish}>Publish</button>
          <button className="btn ghost small" onClick={() => setEditing(true)}>Edit</button>
          <button className="btn ghost small danger" onClick={discard}>Discard</button>
        </>} />
      <p className="lede">{b.description}</p>
      <ImportedFields ctx={ctx} f={{ ...b, title: null, description: null, value_ids: (b.values ?? []).map((v) => v.id), categories: ctx.showCats ? b.categories : null }} />
      {b.draft_source && <p className="impsource">“{b.draft_source}”</p>}
      <p className="meta">{b.proposal_id ? 'Adopted from a proposal.' : 'Added from a document or your own AI.'} Only leaders and admins see it until it is published.</p>
      {children}
      <BehaviorThread ctx={ctx} b={b} />
    </>
  );
}

/** Adopted changes to a ritual, waiting to be published (admins only). */
export function RitualChanges({ ctx, rec, reload, onPublished }) {
  const toast = useToast();
  const list = rec?.changes ?? [];
  if (!list.length) return null;
  async function go(c, discard) {
    try { await publishRitualChange(c.id, discard); toast(discard ? 'Change dropped.' : 'Published.'); await ctx.reload?.(); onPublished?.(); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <>
      {list.map((c) => (
        <div key={c.id} className="behaviorbanner" role="status">
          <h4>Adopted change, waiting to be published</h4>
          {c.cadence && <p><b>Cadence:</b> {c.cadence}</p>}
          {c.practice && <p><b>The practice:</b> {c.practice}</p>}
          {c.ritual_description && <p><b>Description:</b> {c.ritual_description}</p>}
          <p className="meta">Proposed by {c.name ?? 'someone'} · adopted {fmtDay(c.at)}. Nobody sees it until you publish.</p>
          <div className="btnrow">
            <button className="btn small" onClick={() => go(c, false)}>Publish the change</button>
            <button className="btn ghost small" onClick={() => go(c, true)}>Drop it</button>
          </div>
        </div>
      ))}
    </>
  );
}

/** Adopted changes to a system or rhythm, waiting for whoever runs it to make them with Edit. */
export function PracticeChanges({ rec, reload, onMake }) {
  const toast = useToast();
  const list = rec?.changes ?? [];
  if (!list.length) return null;
  async function finish(c, said) {
    try { await finishPracticeChange(c.id); toast(said); reload(); } catch (e) { toast(e.message); }
  }
  return (
    <>
      {list.map((c) => (
        <div key={c.id} className="behaviorbanner" role="status">
          <h4>Adopted change, waiting to be made</h4>
          <p>{c.description}</p>
          <p className="meta">Proposed by {c.name ?? 'someone'} · adopted {fmtDay(c.at)}. Make the change opens Edit; saving there clears this.</p>
          <div className="btnrow">
            <button className="btn small" onClick={() => onMake(async () => { await finishPracticeChange(c.id).catch(() => {}); reload(); })}>Make the change</button>
            <button className="btn ghost small" onClick={() => finish(c, 'Marked as made.')}>Already made</button>
            <button className="btn ghost small" onClick={() => finish(c, 'Change dropped.')}>Drop it</button>
          </div>
        </div>
      ))}
    </>
  );
}
