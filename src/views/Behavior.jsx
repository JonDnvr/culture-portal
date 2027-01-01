import Section, { openSection } from '../components/Section.jsx';
import React, { useState, useEffect } from 'react';
import { Icon } from '../components/icons.jsx';
import {
  applySystem, savePlacementTemplate, removePlacement,
  applyRitual, unapplyRitual, createRitual, updateRitual, saveRitualPractice, setRitualSystems,
  updateBehavior, deleteBehavior, listRecognitions, listStories, listIterations, markFluency, getAiUsage
} from '../lib/api.js';
import { pad, NumList, Tag, NamesTag, BNum, Modal, Avatar, findPerson, useToast, confirmAction, ItemHead, MoreMenu, RunMenu, copyLink, Grow } from '../components/ui.jsx';
import { KeepDraft } from '../components/records.jsx';
import { openHowto } from '../components/reviewEvent.js';
import PersonPicker from '../components/PersonPicker.jsx';
import { ownerChoices } from '../components/CloseOptions.jsx';
import { RemoveExample } from '../components/examples.jsx';
import { FluencyBadge, fluencyName, Metronome, Nodes, WeekMarks } from '../components/badges.jsx';
import { useBehaviorBadges, FluencyDetail, PracticeDetail, ConnectionDetail } from '../components/badgeDetails.jsx';
import { termFor } from '../lib/term.js';
import { categoriesOf } from '../lib/categories.js';
import { plainText } from '../lib/format.js';
import { fmtDay } from '../lib/dates.js';
import { clickOpen } from '../components/ListSocial.jsx';
import { BehaviorThread, DraftBehavior } from '../components/BehaviorThread.jsx';
import { isDraftText } from '../lib/drafts.js';
import { isFinal, canPractice } from '../lib/ideas.js';
import { makeFinal } from '../lib/api.js';
import { PracticeList } from '../components/Ideas.jsx';
import { goLive, AsyncStart } from '../components/startSession.jsx';
import { RecordIteration, PlacementForm, RitualForm } from '../components/lazy.jsx';
import { systemsHolding, canStart, launchHeld } from '../lib/agenda.js';
import LaunchNote from '../components/LaunchNote.jsx';
import { byCulture, CULTURE } from '../lib/filters.js';
import SearchPick from '../components/SearchPick.jsx';
import { MilesAsk } from '../components/MilesAskButton.jsx';

const DEFAULT_TERM = termFor(null);


/** Arriving from a notice: opens "How to practice it" and brings the part that changed into view (R11.30). */
function usePracticePart(id) {
  useEffect(() => {
    const go = () => {
      const want = window.__cpPractice;
      if (!want || want.id !== id) return;
      let tries = 0;
      const look = () => {
        window.dispatchEvent(new CustomEvent('cp-section', { detail: 'howto' }));
        const el = document.getElementById(`bp-${want.part}`) ?? document.getElementById('howto');
        if (!el && tries++ < 20) { setTimeout(look, 150); return; }
        window.__cpPractice = null;
        setTimeout(() => (document.getElementById(`bp-${want.part}`) ?? el)?.scrollIntoView({ block: 'start' }), 60);
      };
      look();
    };
    go();
    window.addEventListener('cp-practice', go);
    return () => window.removeEventListener('cp-practice', go);
  }, [id]);
}

export default function Behavior({ ctx, id }) {
  usePracticePart(id);
  const { behaviors, systems, rituals, values, categories, canEdit, reload, goto, org, term } = ctx;
  const b = behaviors.find((x) => x.id === id) ?? (ctx.draftBehaviors ?? []).find((x) => x.id === id);
  const [modal, setModal] = useState(null);
  const badges = useBehaviorBadges(ctx);

  // Opening the behavior is reading its full description: the first fluency
  // step. The rings then refresh, so the step shows straight away.
  useEffect(() => {
    if (!b || b.is_draft) return;
    // Only the first reading changes anything; later visits skip the refetch unless it is stale.
    const had = (ctx.activity.fluencyMarks ?? []).some((m) => m.behavior_id === b.id && m.step === 'description');
    markFluency(org.id, b.id, 'description').catch(() => {}).finally(() => ctx.refreshActivity(had ? { ifStale: true } : {}));
  }, [org.id, b?.id]);
  const [recent, setRecent] = useState({ stories: [], recognitions: [], iterations: [] });
  // Arriving from a story or recognition count: Recent opens on those, all of them (R11.33).
  const [posts, setPosts] = useState(false);
  useEffect(() => {
    setPosts(false);
    let timer = null;
    const show = () => {
      window.__cpPending = null;
      setPosts(true);
      openSection(`recent-${id}`);
      timer = setTimeout(() => document.getElementById(`recent-${id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 400);
    };
    const mine = (d) => d?.kind === 'behavior' && d.id === id && d.action === 'posts';
    const on = (e) => { if (mine(e.detail)) show(); };
    if (mine(window.__cpPending)) show();
    window.addEventListener('cp-thread', on);
    return () => { clearTimeout(timer); window.removeEventListener('cp-thread', on); };
  }, [id]);
  const [showOld, setShowOld] = useState(false);
  const toast = useToast();
  const days = org.recent_days ?? 45;

  useEffect(() => {
    if (!b) return;
    Promise.all([
      listStories(org.id, { behaviorId: b.id }),
      listRecognitions(org.id, { behaviorId: b.id }),
      listIterations(org.id, { behaviorId: b.id })
    ]).then(([stories, recognitions, iterations]) =>
      setRecent({ stories, recognitions, iterations })
    ).catch(() => setRecent({ stories: [], recognitions: [], iterations: [] }));
  }, [org.id, b?.id]);

  if (!b) return <div className="empty">{term.One} not found.</div>;
  if (b.is_draft) return <DraftBehavior ctx={ctx} b={b}><PracticeActions ctx={ctx} b={b} /></DraftBehavior>;

  // R9: the systems that hold it, through its rituals on their agendas.
  const held = systemsHolding(ctx, b);
  const PART_WORD = { before: 'before the session', meeting: 'in the session', after: 'after the session' };

  const sharedWith = (ritualId) =>
    behaviors.filter((x) => x.id !== b.id && x.rituals.some((r) => r.id === ritualId));

  // Rituals that apply to every behavior belong on every behavior page.
  const universal = rituals.filter((r) => r.applies_to_all);
  const appliedRituals = [...universal, ...b.rituals.filter((r) => !r.applies_to_all)];

  async function drop() {
    if (!(await confirmAction({ title: `Delete ${pad(b.number)}. ${b.title}?`, body: 'Its stories and recognition go with it. This cannot be undone.' }))) return;
    try { await deleteBehavior(b.id); toast('Behavior deleted.'); await reload(); goto('clarity'); }
    catch (e) { toast(e.message); }
  }

  async function finish() {
    try { await makeFinal('behavior', b.id); toast(`This ${term.one} is final now.`); await reload(); }
    catch (e) { toast(e.message); }
  }

  // Archive takes it off Name and its lists; its stories, recognition and history stay (R10.10).
  async function archive() {
    if (!(await confirmAction({ title: `Archive ${pad(b.number)}. ${b.title}?`, body: 'It leaves Name and the lists. Its stories, recognition, and history stay, and Name\'s Archived list can restore it.', action: 'Archive' }))) return;
    try { await updateBehavior(b.id, { archived: true }); toast('Archived. Name\'s Archived list can restore it.'); await reload(); goto('clarity'); }
    catch (e) { toast(e.message); }
  }

  async function detachRitual(ritualId, name) {
    if (!(await confirmAction({ title: `Remove "${name}" from this ${term.one}?`, body: 'The ritual stays available to others.', action: 'Remove' }))) return;
    try { await unapplyRitual(b.id, ritualId); toast(`Ritual removed from this ${term.one}.`); reload(); }
    catch (e) { toast(e.message); }
  }

  return (
    <>
      <BehaviorThread ctx={ctx} b={b} head={(ask) => <>
      <ItemHead back={() => goto('clarity')} backLabel="Back to Name" marker={term.One}
        title={<><BNum n={b.number} /> {b.title}</>}
        pills={b.is_example && <Tag type="warn">{org.has_example_content ? 'Example, edit it to make it yours' : 'Draft, edit it to make it final'}</Tag>}
        actions={<>
          {ask}
          <RemoveExample ctx={ctx} kind="behavior" row={b} onDone={() => goto('clarity')} />
          {canEdit && <button className="btn ghost small" onClick={() => setModal({ kind: 'editBehavior' })}><Icon name="pencil" size={14} /> Edit</button>}
          <MoreMenu items={[
            { label: 'Copy link', onClick: () => copyLink(`${window.location.origin}/behavior/${b.id}`) },
            canEdit && isDraftText(org, b) && { label: 'Make final', onClick: finish },
            canEdit && { label: 'Archive', onClick: archive },
            canEdit && { label: 'Delete', danger: true, onClick: drop }
          ]} />
        </>} />
      </>} intro={<>
      <p className="lede">{b.description}</p>

      <div className="badgerow">
        <button className="zone zbadge" onClick={() => setModal({ kind: 'fluency' })}
          title={`${fluencyName(badges.fluency[b.id], term)}: how it is earned`}>
          <FluencyBadge f={badges.fluency[b.id]} size={42} />
        </button>
        <div className="chips">
          {badges.connection[b.id] && (
            <button className="chip gold" onClick={() => setModal({ kind: 'connection' })}>
              <Nodes size={13} /> Connection
            </button>
          )}
          <button className="chip gold" onClick={() => setModal({ kind: 'practice' })}>
            <Metronome size={13} /> Practiced {badges.practiced[b.id].count} of {badges.practiced[b.id].of}
            {' '}<WeekMarks marks={badges.practiced[b.id].marks} />
          </button>
        </div>
      </div>
      </>} tags={<>
        {b.values.map((v) => <Tag key={v.id} type="value">{v.name}</Tag>)}
        {categoriesOf(b).map((c) => <Tag key={c} type="category">{c}</Tag>)}
        <NamesTag type="system" names={held.map((g) => g.system.name)} noun="Systems" behaviorId={b.id} none={<Tag type="warn">No system</Tag>} />
        {held.length === 1 && <Tag type="warn">Thin support</Tag>}
        <NamesTag type="ritual" names={appliedRituals.map((r) => r.name)} noun="Rituals" behaviorId={b.id} />
      </>} guide={(rec, reloadRec) =>
      <Section k="behavior.guide" title="How to practice it" id="howto" startsOpen>
      <div className="block" id="bp-quick_tip"><h4>Try this</h4><p>{b.quick_tip}</p></div>
      {[['tip', 'coaching_tips'], ['point', 'teaching_points'], ['question', 'questions']].map(([part, field]) => <div key={part} id={`bp-${field}`}><PracticeList ctx={ctx} b={b} rec={rec} reload={reloadRec} part={part} /></div>)}

      <div className="block missbox">
        <h4 id="bp-failure_state">When we miss</h4><p>{b.failure_state}</p>
        <h4 id="bp-hard_rule" style={{ marginTop: 14 }}>The rule that makes it real</h4><p>{b.hard_rule}</p>
      </div>
      <PracticeActions ctx={ctx} b={b} />
      </Section>} after={<>

      <Section k="behavior.systems" title={`Systems (${held.length})`}>
        {held.length ? held.map(({ system: s, via }) => (
          <div key={s.id} className="placement sys" {...clickOpen(() => ctx.openRecord('system', s.id))}>
            <div className="ph">
              <button type="button" className="psys linkbtn" onClick={() => ctx.openRecord('system', s.id)}>{s.name}</button>
              {s.description && <span className="pmeta">{s.description}</span>}
            </div>
            <p className="pact">
              Through {via.map((x, i) => (
                <React.Fragment key={x.id}>{i ? ', ' : ''}<button className="xlink" onClick={() => ctx.openRecord('ritual', x.ritual.id)}>{x.ritual.name}</button>
                  <span className="meta"> ({PART_WORD[x.part]}{x.ritual.applies_to_all ? `, when it's the ${term.one} of the week` : ''})</span></React.Fragment>
              ))}
            </p>
            <div className="btnrow">
              <button className="btn ghost small" onClick={() => ctx.openRecord('system', s.id)}>Open</button>
              {launchHeld(ctx, { system: s }) && <LaunchNote ctx={ctx} />}
              {canStart(ctx, { system: s }) && !s.archived && <RunMenu system={s} live={() => goLive(ctx, { system: s }).catch((e) => toast(e.message))} here={() => goLive(ctx, { system: s, here: true })} async={() => setModal({ kind: 'async', system: s })} />}
            </div>
          </div>
        )) : <div className="empty">None of its rituals is on a system's agenda yet. On Practice, Playbook, open a system and choose Edit to add one.</div>}
        {held.length === 1 && (
          <div className="notice flagnotice">One system only. A {term.one} reinforced in a single system usually fades within a quarter.</div>
        )}
        {b.placements.length > 0 && (
          <div className="plblock">
            <button className="xlink" aria-expanded={showOld} onClick={() => setShowOld(!showOld)}>
              {showOld ? '▾' : '▸'} Older placements ({b.placements.length})
            </button>
          </div>
        )}
        {showOld && (b.placements.length > 0 ? b.placements.map((p) => (
          <div key={p.id} className="placement sys">
            <div className="ph">
              <span className="psys">{p.system}</span>
              <span className="pmeta">{p.cadence}</span>
            </div>
            <p className="pact">{p.artifact}</p>
            <div className="btnrow">
              {ctx.viewOnly?.('system', p.systemId) ? null : p.template
                ? <RunMenu ghost here={() => setModal({ kind: 'runSystem', p })} />
                : canEdit
                  ? <button className="btn ghost small" onClick={() => setModal({ kind: 'writeTemplate', p })}>Write the template</button>
                  : <button className="btn ghost small" disabled>No template yet</button>}
              {!p.template && !ctx.viewOnly?.('system', p.systemId) && (
                <button className="btn ghost small" onClick={() => setModal({ kind: 'runSystem', p })}>Record a run</button>
              )}
              {canEdit && !ctx.viewOnly?.('system', p.systemId) && (
                <button className="btn ghost small" onClick={() => setModal({ kind: 'editPlacement', p })}><Icon name="pencil" size={14} /> Edit</button>
              )}
              {canEdit && !ctx.viewOnly?.('system', p.systemId) && (
                <button className="btn ghost small" onClick={async () => {
                  if (!(await confirmAction({ title: `Remove this ${term.one} from ${p.system}?`, body: 'Its template for this system goes with it.', action: 'Remove' }))) return;
                  await removePlacement(p.id); toast('System removed.'); reload();
                }}>Remove</button>
              )}
            </div>
          </div>
        )) : <div className="empty">No older placements.</div>)}
      </Section>

      <Section k="behavior.rituals" title={`Rituals (${appliedRituals.length})`}
        actions={canEdit && !ctx.practiceOff && <>
          <button className="btn small" onClick={() => setModal({ kind: 'applyRitual' })}>Apply existing</button>
          {' '}
          <button type="button" className="capadd" onClick={() => setModal({ kind: 'newRitual' })}>+ Ritual</button>
        </>}>
        {appliedRituals.length ? appliedRituals.map((r) => {
          const shared = sharedWith(r.id);
          return (
            <div key={r.id} className="placement rit" {...clickOpen(() => ctx.openRecord('ritual', r.id))}>
              <div className="ph">
                <span><button type="button" className="psys linkbtn" onClick={() => ctx.openRecord('ritual', r.id)}>{r.name}</button>{r.is_example && <> <Tag type="warn">Example</Tag></>}</span>
                <span className="pmeta">{r.owner} / {r.cadence}</span>
              </div>
              <p className="pact">{r.description}</p>
              <div className="tagrow">
                {r.applies_to_all
                  ? <Tag type="ritual">Applies to every {term.one}</Tag>
                  : shared.length
                    ? <Tag type="ritual">Shared with <NumList items={shared} /></Tag>
                    : <Tag type="ritual">Used here only</Tag>}
              </div>
              <div className="btnrow">
                <button className="btn ghost small" onClick={() => ctx.openRecord('ritual', r.id)}>Open</button>
                {launchHeld(ctx, { ritual: r }) && <LaunchNote ctx={ctx} />}
                {canStart(ctx, { ritual: r }) && !r.archived && <RunMenu live={() => goLive(ctx, { ritual: r, behaviorIds: r.applies_to_all ? [b.id] : null }).catch((e) => toast(e.message))} here={() => goLive(ctx, { ritual: r, here: true, behaviorIds: r.applies_to_all ? [b.id] : null })} async={() => setModal({ kind: 'async', ritual: r, behaviorIds: r.applies_to_all ? [b.id] : null })} />}
                {canEdit && !r.applies_to_all && !ctx.viewOnly?.('ritual', r.id) && <button className="btn ghost small" onClick={() => detachRitual(r.id, r.name)}>Remove</button>}
              </div>
              {canEdit && (shared.length > 0 || r.applies_to_all) && (
                <p className="meta" style={{ marginTop: 8 }}>
                  Editing this ritual changes it for every {term.one} that uses it.
                </p>
              )}
            </div>
          );
        }) : <div className="empty">No rituals applied. Rituals are the repeatable practices that make this {term.one} happen without anyone remembering to do it.</div>}
      </Section>

      </>} recent={
      <Section k="behavior.recent" title="Recent" id={`recent-${b.id}`}>
        <p className="meta">{posts ? 'Stories and recognition, all of them.' : `Last ${days} days.`} Open any line for the full record.</p>
        {posts && <button type="button" className="linkbtn" onClick={() => setPosts(false)}>Show everything recent</button>}
        <RecentList
          items={[
            ...recent.stories.filter((x) => !posts || (!x.is_draft && !x.archived)).map((x) => ({
              kind: 'Story', id: x.id, open: 'story', when: x.created_at,
              who: findPerson(ctx.people, { id: x.author_id, name: x.author_name }), whoName: x.author_name,
              lead: x.author_name, text: plainText(x.body), extra: (x.story_attachments ?? []).length
            })),
            ...recent.recognitions.filter((x) => !posts || (!x.is_draft && !x.archived)).map((x) => ({
              kind: 'Recognition', id: x.id, open: 'recognition', when: x.created_at,
              who: findPerson(ctx.people, { id: x.recipient_user_id, name: x.recipient }), whoName: x.recipient,
              lead: `${x.author_name} → ${x.recipient}${x.title ? `: ${x.title}` : ''}`, text: plainText(x.body),
              extra: (x.attachments ?? []).length
            })),
            ...(posts ? [] : recent.iterations).map((x) => ({
              kind: x.system ? 'Session' : 'Ritual run', id: x.id, open: 'iteration', when: x.held_at,
              who: findPerson(ctx.people, { id: x.recorded_by, name: x.recorded_by_name }), whoName: x.recorded_by_name,
              lead: x.ritual?.name ?? x.system?.name ?? 'Run',
              text: x.notes || `Run by ${x.recorded_by_name}`, extra: (x.attachments ?? []).length
            }))
          ]}
          onOpen={(kind, id) => ctx.openRecord(kind, id)} term={term} all={posts} />
      </Section>
      } />

      {modal?.kind === 'async' && <AsyncStart ctx={ctx} system={modal.system ?? null} ritual={modal.ritual ?? null} behaviorIds={modal.behaviorIds ?? null} onClose={() => setModal(null)} />}
      {modal?.kind === 'editBehavior' && (
        <BehaviorForm behavior={b} values={values} categories={categories} toast={toast} wide term={term}
          title={`Edit ${term.one}`} keepable={isDraftText(org, b)} ctx={ctx}
          onClose={() => setModal(null)}
          onSave={async (fields) => { await updateBehavior(b.id, fields); toast(`${term.One} updated.`); setModal(null); reload(); }} />
      )}
      {modal?.kind === 'system' && (
        <ApplySystemForm behavior={b} systems={systems} ctx={ctx} toast={toast}
          onDone={() => { setModal(null); reload(); }} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'applyRitual' && (
        <ApplyRitualForm ctx={ctx} behavior={b} rituals={rituals} toast={toast} term={term}
          onDone={() => { setModal(null); reload(); }} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'newRitual' && (
        <RitualForm title="New ritual" ctx={ctx} toast={toast} systems={ctx.systems} onClose={() => setModal(null)}
          note={`It is created for ${org.name} and applied to this ${term.one}. You can apply it to others later.`}
          onSave={async (fields, _behaviorIds, systemIds) => {
            const r = await createRitual(org.id, fields);
            await applyRitual(b.id, r.id);
            if (systemIds?.length) await setRitualSystems(r.id, systemIds);
            toast('Ritual created and applied.'); setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'editRitual' && (
        <RitualForm title="Edit ritual" ctx={ctx} initial={ctx.rituals.find((x) => x.id === modal.r.id) ?? modal.r} systems={ctx.systems}
          toast={toast} onClose={() => setModal(null)}
          onSave={async (fields, _behaviorIds, systemIds) => {
            await updateRitual(modal.r.id, fields);
            if (systemIds) await setRitualSystems(modal.r.id, systemIds);
            toast('Ritual updated.'); setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'runSystem' && (
        <RecordIteration ctx={ctx} system={{ id: modal.p.systemId, name: modal.p.system }} placement={modal.p}
          readFor={[b.id]} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'runHeld' && (
        <RecordIteration ctx={ctx} system={modal.s} readFor={[b.id]}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'runRitual' && (
        <RecordIteration ctx={ctx} ritual={modal.r} readFor={[b.id]}
          onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} toast={toast} />
      )}
      {modal?.kind === 'fluency' && (
        <FluencyDetail ctx={ctx} behavior={b} f={badges.fluency[b.id]} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'practice' && (
        <PracticeDetail ctx={ctx} behavior={b} p={badges.practiced[b.id]} scopeName={badges.scopeName}
          sessionId={badges.sessionId} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'connection' && (
        <ConnectionDetail ctx={ctx} behavior={b} scopeName={badges.scopeName}
          recentDays={badges.recentDays} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'editPlacement' && (
        <PlacementForm system={{ id: modal.p.systemId, name: modal.p.system }} placement={modal.p}
          behavior={b} toast={toast} onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />
      )}
      {modal?.kind === 'writeTemplate' && (
        <TextForm title={modal.initial ? 'Edit the template' : 'Write the template'} label="Template"
          initial={modal.initial ?? ''} onClose={() => setModal(null)}
          onSave={async (text) => { await savePlacementTemplate(modal.p.id, text); toast('Template saved.'); setModal(null); reload(); }} />
      )}
      {modal?.kind === 'writePractice' && (
        <TextForm title="Write the practice" label="The practice" initial=""
          onClose={() => setModal(null)}
          onSave={async (text) => { await saveRitualPractice(modal.r.id, text); toast('Practice saved.'); setModal(null); reload(); }} />
      )}
    </>
  );
}

/** Writing how to practice it, for whoever may: the same two buttons on a published page and an unpublished one. */
function PracticeActions({ ctx, b }) {
  if (!canPractice(ctx, b)) return null;
  return (
    <>
      <button type="button" className="btn ghost small" onClick={() => openHowto(b.id)}>Edit how to practice</button>
      <AskMilesToDraft ctx={ctx} b={b} />
    </>
  );
}

/** Opens Miles with the question written. Not shown when Miles is off. */
function AskMilesToDraft({ ctx, b }) {
  const [coach, setCoach] = useState(null);
  useEffect(() => {
    getAiUsage(ctx.org.id).then((u) => setCoach(u?.enabled && u.allowance > 0 ? u.coach_name || 'Miles' : null)).catch(() => {});
  }, [ctx.org.id]);
  if (!coach || !ctx.openMilesAsk) return null;
  return (
    <div className="block askdraft">
      <MilesAsk label={`Ask ${coach} to draft this`}
        onClick={() => ctx.openMilesAsk(`Draft "How to practice it" for ${ctx.term.one} ${pad(b.number)}, ${b.title}.${b.is_draft ? ' It isn’t published yet.' : ''}`)} />
      <p className="meta">{coach} searches the web for your organization's name and this {ctx.term.one}. {isFinal(b) ? 'You approve what\'s saved.' : 'What you save is kept, to approve once its wording is final.'}</p>
    </div>
  );
}

/** One list, newest first, each row labelled by type. Reading, not posting. */
function RecentList({ items, onOpen, term = DEFAULT_TERM, all = false }) {
  const rows = [...items].sort((a, b) => new Date(b.when) - new Date(a.when)).slice(0, all ? undefined : 8);
  if (!rows.length) {
    return <div className="empty">Nothing recorded for this {term.one} yet. Practice it, tell a story, or recognize someone, and it shows here.</div>;
  }
  return (
    <div className="recentlist">
      {rows.map((it) => (
        <button key={`${it.kind}-${it.id}`} className="recentrow" onClick={() => onOpen(it.open, it.id)}>
          <span className="rr-left">
            <span className={`typetag t-${it.open}`}>{it.kind}</span>
            <span className="rr-when">{fmtDay(it.when)}</span>
          </span>
          <span className="rr-main">
            <span className="rr-lead who2"><Avatar person={it.who} name={it.whoName} size={18} />{it.lead}</span>
            <span className="rr-text">{it.text}</span>
          </span>
          <span className="rr-side">
            {it.extra > 0 && <span className="rr-extra">{it.extra} file{it.extra === 1 ? '' : 's'}</span>}
          </span>
        </button>
      ))}
    </div>
  );
}

/** One form for creating and editing a behavior; lists are one item per line. */
export function BehaviorForm({ behavior, values, categories, onSave, onClose, toast, wide, term = DEFAULT_TERM, title = `Edit ${term.one}`, keepable = false, ctx = null }) {
  const [f, setF] = useState({
    number: behavior?.number ?? '',
    title: behavior?.title ?? '',
    description: behavior?.description ?? '',
    // R7: the 6Cs this behavior carries, any number, none required.
    categories: [...(behavior?.categories ?? [])],
    quick_tip: behavior?.quick_tip ?? '',
    coaching_tips: (behavior?.coaching_tips ?? []).join('\n'),
    teaching_points: (behavior?.teaching_points ?? []).join('\n'),
    questions: (behavior?.questions ?? []).join('\n'),
    failure_state: behavior?.failure_state ?? '',
    hard_rule: behavior?.hard_rule ?? '',
    valueIds: (behavior?.values ?? []).map((v) => v.id),
    owner_id: behavior?.owner_id ?? ''
  });
  const [busy, setBusy] = useState(false);
  const [keepDraft, setKeepDraft] = useState(false);
  // Only the title and description make a draft final.
  const reworded = !!behavior && (f.title.trim() !== behavior.title || f.description.trim() !== behavior.description);

  const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  const toggleCat = (name) => setF({
    ...f,
    categories: f.categories.includes(name) ? f.categories.filter((x) => x !== name) : [...f.categories, name]
  });
  const toggleValue = (id) => setF({
    ...f,
    valueIds: f.valueIds.includes(id) ? f.valueIds.filter((x) => x !== id) : [...f.valueIds, id]
  });

  async function save() {
    if (!f.title.trim() || !f.description.trim()) return toast(`A ${term.one} needs a title and a description.`);
    setBusy(true);
    try {
      await onSave({
        number: Number(f.number) || undefined,
        title: f.title.trim(),
        description: f.description.trim(),
        categories: f.categories,
        quick_tip: f.quick_tip.trim(),
        coaching_tips: lines(f.coaching_tips),
        teaching_points: lines(f.teaching_points),
        questions: lines(f.questions),
        failure_state: f.failure_state.trim(),
        hard_rule: f.hard_rule.trim(),
        valueIds: f.valueIds,
        ...((f.owner_id || null) !== (behavior?.owner_id ?? null) ? { owner_id: f.owner_id || null } : {}),
        ...(keepable && keepDraft ? { keepDraft: true } : {})
      });
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={title} onClose={onClose} wide={wide !== false}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save behavior'}</button>
      </>}>
      <label className="fl">Number</label>
      <input type="text" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} />
      <label className="fl">Title, a verb phrase</label>
      <Grow oneLine value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <label className="fl">Description</label>
      <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      {ctx?.canEdit && <>
        <label className="fl" htmlFor="beh-owner">Owner</label>
        <PersonPicker ctx={ctx} id="beh-owner" people={ownerChoices(ctx)} value={f.owner_id || null} placeholder="None" label="Owner"
          onChange={(v) => v && setF({ ...f, owner_id: v })} />
      </>}
      <label className="fl">Values this carries</label>
      <div className="tagrow">
        {values.map((v) => (
          <button key={v.id} className="pill value" aria-pressed={f.valueIds.includes(v.id)}
            onClick={() => toggleValue(v.id)}>{v.name}</button>
        ))}
      </div>
      {/* Hidden with the 6C tags off; what was picked is kept. */}
      <div className="sixcs">
        <label className="fl">6Cs this carries</label>
        <div className="tagrow">
          {categories.map((c) => (
            <button key={c.name} className="pill" aria-pressed={f.categories.includes(c.name)}
              title={c.question} onClick={() => toggleCat(c.name)}>{c.name}</button>
          ))}
        </div>
        <p className="meta">Pick any that fit; none is fine. It shows under each one in the category filters and counts.</p>
      </div>
      <label className="fl">Try this</label>
      <Grow oneLine value={f.quick_tip} onChange={(e) => setF({ ...f, quick_tip: e.target.value })} />
      <label className="fl">Coaching tips, one per line</label>
      <textarea rows={3} value={f.coaching_tips} onChange={(e) => setF({ ...f, coaching_tips: e.target.value })} />
      <label className="fl">Teaching points, one per line</label>
      <textarea rows={3} value={f.teaching_points} onChange={(e) => setF({ ...f, teaching_points: e.target.value })} />
      <label className="fl">Questions for discussion, one per line</label>
      <textarea rows={3} value={f.questions} onChange={(e) => setF({ ...f, questions: e.target.value })} />
      <label className="fl">When we miss</label>
      <textarea rows={2} value={f.failure_state} onChange={(e) => setF({ ...f, failure_state: e.target.value })} />
      <label className="fl">The rule that makes it real</label>
      <textarea rows={2} value={f.hard_rule} onChange={(e) => setF({ ...f, hard_rule: e.target.value })} />
      {keepable && reworded && <KeepDraft checked={keepDraft} onChange={setKeepDraft} />}
    </Modal>
  );
}

function ApplySystemForm({ behavior, systems, ctx, onDone, onClose, toast }) {
  const used = new Set(behavior.placements.map((p) => p.systemId));
  const available = systems.filter((s) => !used.has(s.id));
  const [f, setF] = useState({ systemId: available[0]?.id, cadence: '', artifact: '', template: '' });

  async function save() {
    if (!f.cadence.trim() || !f.artifact.trim())
      return toast('Cadence and artifact are both required.');
    try {
      await applySystem(ctx.org.id, behavior.id, f);
      toast(f.template ? 'System applied with its template.' : 'System applied.');
      onDone();
    } catch (e) { toast(e.message); }
  }

  return (
    <Modal title="Apply a system" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={!available.length}>Apply system</button>
      </>}>
      {available.length ? (
        <>
          <label className="fl">System category</label>
          <SearchPick value={f.systemId ?? ''} onChange={(v) => setF({ ...f, systemId: v })} label="System category" items={available.map((s) => ({ id: s.id, name: s.name }))} />
          <label className="fl">Cadence</label>
          <input type="text" placeholder="Every session, at hire, quarterly"
            value={f.cadence} onChange={(e) => setF({ ...f, cadence: e.target.value })} />
          <label className="fl">Artifact</label>
          <Grow oneLine placeholder="The thing that exists: a form, a log, a question"
            value={f.artifact} onChange={(e) => setF({ ...f, artifact: e.target.value })} />
          <label className="fl">Template, optional now</label>
          <textarea rows={6} placeholder="The actual words: the agenda block, the interview question, the checklist item"
            value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })} />
        </>
      ) : <div className="empty">Every system category is already applied to this {ctx.term.one}.</div>}
    </Modal>
  );
}

function ApplyRitualForm({ ctx, behavior, rituals, onDone, onClose, toast, term = DEFAULT_TERM }) {
  const used = new Set(behavior.rituals.map((r) => r.id));
  const available = rituals.filter((r) => !used.has(r.id));
  const [id, setId] = useState(available[0]?.id);

  async function save() {
    try { await applyRitual(behavior.id, id); toast('Ritual applied. Its practice comes with it.'); onDone(); }
    catch (e) { toast(e.message); }
  }

  return (
    <Modal title="Apply an existing ritual" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        {available.length > 0 && <button className="btn" onClick={save}>Apply ritual</button>}
      </>}>
      <p className="quiet">The practice comes with the ritual. Editing it later updates every {term.one} that uses it.</p>
      {available.length ? (
        <>
          <label className="fl">Ritual</label>
          <SearchPick value={id ?? ''} onChange={setId} label="Ritual"
            items={byCulture(ctx, available).flatMap((list, i) => list.map((r) => ({ id: r.id, name: r.name, note: r.cadence, group: i ? CULTURE : null })))} />
        </>
      ) : <div className="empty">Every ritual is already applied here. Use + Ritual to write another.</div>}
    </Modal>
  );
}

function TextForm({ title, label, initial = '', onSave, onClose }) {
  const [text, setText] = useState(initial);
  return (
    <Modal title={title} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => text.trim() && onSave(text.trim())}>Save</button>
      </>}>
      <label className="fl">{label}</label>
      <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} />
    </Modal>
  );
}
