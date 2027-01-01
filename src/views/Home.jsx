import React, { useEffect, useRef, useState } from 'react';
import { N, Tag, Loading } from '../components/ui.jsx';
import BehaviorActions from '../components/BehaviorActions.jsx';
import HomeBadges from './HomeBadges.jsx';
import { ListSocial, sendThread } from '../components/ListSocial.jsx';
import { cadenceOf, rotationNote, UNIT } from '../lib/gamify.js';
import { categoriesOf, inCategory } from '../lib/categories.js';
import CategoryPractices from '../components/CategoryPractices.jsx';
import { fmtDay } from '../lib/dates.js';
import { myWeek, dismissNotice } from '../lib/api.js';
import { labelsFor, aAn, keepsKind, dueNotices } from '../lib/itemCore.js';
import { tagWord } from '../lib/drafts.js';
import { PARTS, isFinal, questionOfWeek } from '../lib/ideas.js';
import { behaviorIdeas } from '../lib/api.js';
import { personName } from '../lib/itemCore.js';
import { ReadyHome } from '../components/lazy.jsx';
import { anyHeld } from '../lib/filters.js';
import { thankSeed } from '../components/NextStep.jsx';
import TrialGuide from '../components/TrialGuide.jsx';
import { RoundCard } from '../components/CultureStrip.jsx';
import TipBar, { useTrialTips } from '../components/TrialTips.jsx';
import SurveyPeople from '../components/SurveyPeople.jsx';
import { colorOr } from '../../supabase/functions/_shared/button.js';
import { FOOT_WORDS, FOOT_LINK } from '../lib/footLine.js';

export default function Home({ ctx }) {
  const { org, behaviors, values, goto, openBehavior, term, showCats, categories } = ctx;
  const [openValue, setOpenValue] = useState(null);
  const [openCat, setOpenCat] = useState(null);
  const week = behaviors.find((b) => b.id === org.weekly_behavior_id) ?? behaviors[0];
  // Stays once shown: turning on the last stage holds nothing, and its schedule form is still to come.
  const heldFor = useRef(null);
  if (anyHeld(ctx)) heldFor.current = org.id;
  const tips = useTrialTips(ctx);

  return (
    <>
      <TipBar ctx={ctx} tips={tips} />
      <div className="dateline">Week of {new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</div>
      <h1 className="pagetitle">{org.name}</h1>
      <p className="lede">{org.creed}</p>
      {org.has_example_content && tips.tip?.id !== 'content' && (
        <div className="notice examplenotice">
          Some of this is example content, marked with an Example tag. Edit a value or
          a {term.one} to make it yours
          {ctx.canEdit ? (
            <>, or <button className="linkbtn" onClick={() => goto('admin', { tab: 'about' })}>clear the rest from Admin</button>.</>
          ) : '. An admin or the culture champion can clear the rest.'}
        </div>
      )}

      <KeepCopy onOpen={() => openHandout(org, values, behaviors, false, term, showCats)} />
      {tips.claimed && <SurveyPeople org={org} />}
      {ctx.role === 'champion' && <TrialGuide ctx={ctx} tips={tips} />}
      {/* The champion, unless their 30-day guide is showing it; a super user always (R11.33). */}
      {((ctx.role === 'champion' && !tips.facts?.guide) || ctx.isSuper) && <RoundCard ctx={ctx} />}
      <WaitingStack ctx={ctx} />
      {ctx.canLead && heldFor.current === org.id && <ReadyHome ctx={ctx} />}

      {week && (
        <section>
          <div className="sectionhead"><h2>{UNIT[cadenceOf(org).kind].this.replace(/^./, (c) => c.toUpperCase())}</h2><span className="note">{rotationNote(cadenceOf(org))}</span></div>
          <div className="bigcard">
            <div className="kicker"><N n={week.number} dot={false} />{showCats && categoriesOf(week).length ? ` / ${categoriesOf(week).join(', ')}` : ''} / {week.values.map((v) => v.name).join(', ')}</div>
            <h2><button type="button" className="xlink themetitle" onClick={() => openBehavior(week.id)}>{week.title}</button></h2>
            <p className="desc">{week.description}</p>
            {isFinal(week) && <WeekIdeas ctx={ctx} b={week} />}
            <div className="fcardsocial hasquick showquick alwayssocial"><ListSocial ctx={ctx} kind="behavior" id={week.id} title={week.title} onOpen={(id, a) => { openBehavior(id); if (a) sendThread('behavior', id, a); }} /></div>
            <BehaviorActions ctx={ctx} behavior={week} />
          </div>
        </section>
      )}

      {/* Held at its own height until the sessions are in, so nothing below moves. */}
      {ctx.pending ? <section className="homebadges homebadgeswait" aria-busy="true"><Loading /></section> : <HomeBadges ctx={ctx} />}

      <section>
        <div className="sectionhead"><h2>Purpose</h2></div>
        <div className="block"><h4>Shared purpose/mission</h4><p>{org.mission}</p></div>
        <div className="block"><h4>Vision/Where we are going</h4><p>{org.vision}</p></div>
      </section>

      <section>
        <div className="sectionhead"><h2>Values</h2><span className="note">Each one carried by {term.many}</span></div>
        <div className="vgrid">
          {values.map((v) => {
            const carried = behaviors.filter((b) => b.values.some((x) => x.id === v.id));
            const open = openValue === v.id;
            return (
              <div key={v.id} className="vcard boxed">
                <h3><button type="button" className="xlink themetitle" onClick={() => ctx.openRecord('value', v.id)}>{v.name}</button></h3>
                {v.is_example && <div className="tagrow"><Tag type="warn">{tagWord(org)}</Tag></div>}
                <p>{v.description}</p>
                <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="value" id={v.id} title={v.name} /></div>
                <button className="cnt linkbtn" aria-expanded={open}
                  onClick={() => setOpenValue(open ? null : v.id)}>
                  {term.Many} ({carried.length}) {open ? '▴' : '▾'}
                </button>
                {open && (
                  <ul className="vlist">
                    {carried.map((b) => (
                      <li key={b.id}>
                        <button className="linkbtn" onClick={() => openBehavior(b.id)}>
                          <N n={b.number} /> {b.title}
                        </button>
                      </li>
                    ))}
                    {!carried.length && <li className="quiet">No {term.one} carries this value yet.</li>}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>All {term.many}</h2>
          <span className="note">{behaviors.length} in practice</span>
        </div>
        <p className="prose">
          Every behavior, with its coaching, teaching points, discussion questions, the
          systems that hold it and the rituals that carry it.
        </p>
        <div className="btnrow">
          <button className="btn" onClick={() => goto('clarity')}>See the full list</button>
          <button className="btn ghost" onClick={() => openHandout(org, values, behaviors, false, term, showCats)}>Open the handout</button>
          <button className="btn ghost" onClick={() => openHandout(org, values, behaviors, true, term, showCats)}>Open the full handout</button>
        </div>
        <p className="meta" style={{ marginTop: 8 }}>
          The handout is the one-line-per-{term.one} version for a session. The full handout adds
          the coaching tips, teaching points, discussion questions, failure state, and rule, for
          whoever is leading. Both open as a clean page you can print or save as a PDF.
        </p>
      </section>


      {showCats && (
        <section>
          <div className="sectionhead">
            <h2>The 6C categories</h2>
            <span className="note">How each {term.one} is sorted</span>
          </div>
          <p className="prose">
            Our {term.many} sort into six categories. Together they cover how we build personal
            centeredness, inspiration across people, and ensure no part of strong culture is left to
            chance.{' '}
            <a className="quietlink" href="https://horizonlinegroup.com/5cs/" target="_blank" rel="noopener noreferrer">Centeredness</a>
            {' '}allows us to stay steady under pressure and choose our response. It is built from all six Cs.
          </p>
          <div className="cgrid">
            {(categories ?? []).map((c) => {
              const inCat = behaviors.filter((b) => inCategory(b, c.name));
              const open = openCat === c.name;
              return (
                <div key={c.name} className="ccard">
                  <h3>{c.name}</h3>
                  <div className="cq">{c.question}</div>
                  {c.definition && <p>{c.definition}</p>}
                  <button className="cnt" aria-expanded={open} onClick={() => setOpenCat(open ? null : c.name)}>
                    Practices and {term.many} ({inCat.length}) {open ? '▴' : '▾'}
                  </button>
                  {open && <CategoryPractices ctx={ctx} name={c.name} question={c.question}>{() => (
                    <ul className="vlist">
                      {inCat.map((b) => (
                        <li key={b.id}>
                          <button className="linkbtn" onClick={() => openBehavior(b.id)}><N n={b.number} /> {b.title}</button>
                        </li>
                      ))}
                      {!inCat.length && <li className="quiet">No {term.one} carries {c.name} yet. Pick it on a {term.one}'s edit form.</li>}
                    </ul>
                  )}</CategoryPractices>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <footer className="homefoot">{FOOT_WORDS} <a href={FOOT_LINK.href} target="_blank" rel="noopener noreferrer">{FOOT_LINK.text}</a></footer>
    </>
  );
}

/** Arrived from "Print or save your culture": the handout, one click away. */
function KeepCopy({ onOpen }) {
  const [asked, setAsked] = useState(() => !!window.__cpHandout);
  useEffect(() => { window.__cpHandout = false; }, []);
  if (!asked) return null;
  return (
    <section className="panel readycard" aria-label="Keep a copy of your culture">
      <h3>Keep a copy of your culture</h3>
      <p>Open the handout with your purpose, vision, values, and behaviors, then choose Print or save as PDF.</p>
      <div className="btnrow">
        <button type="button" className="btn small" onClick={onOpen}>Open the handout</button>
        <button type="button" className="btn ghost small" onClick={() => setAsked(false)}>Close</button>
      </div>
    </section>
  );
}

/**
 * Builds the handout as its own page rather than printing the app. Two
 * depths: the short one for the room, the full one for whoever is leading.
 */
function openHandout(org, values, behaviors, full, term, showCats = true) {
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = (n) => String(n).padStart(2, '0');
  const list = (items, title) => (items?.length
    ? `<div class="detail"><span class="dlabel">${title}</span><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
    : '');
  const line = (text, title) => (text
    ? `<div class="detail"><span class="dlabel">${title}</span><p>${esc(text)}</p></div>`
    : '');

  // Ours, not theirs: said beside each one so a printed page isn't mistaken for their own.
  const mark = (r) => (r.is_example ? ` <span class="ex">(${tagWord(org)})</span>` : '');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(org.name)} — ${esc(term.many)}${full ? ', full' : ''}</title>
<style>
  :root{
    --ink:#151A18;--soft:#3E4A46;--muted:#5F6C67;--line:#D4DAD6;
    --accent:${esc(colorOr(org.accent))};
    --value:#B5541C;--category:#4F7052;
  }
  *{box-sizing:border-box}
  body{margin:0;background:#f4f5f3;color:var(--ink);
    font-family:Georgia,'Times New Roman',serif;line-height:1.55}
  .sheet{max-width:820px;margin:28px auto;background:#fff;padding:44px 52px;
    box-shadow:0 1px 4px rgba(0,0,0,.12)}
  header{border-bottom:3px solid var(--accent);padding-bottom:14px;margin-bottom:22px}
  h1{font-size:30px;margin:0}
  .sub{font-family:system-ui,sans-serif;font-size:12px;color:var(--muted);margin-top:4px}
  .creed{font-style:italic;color:var(--soft);margin:12px 0 0}
  h2{font-size:16px;margin:26px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:24px}
  .values li{margin-bottom:5px}
  .values strong{color:var(--value)}
  .behavior{break-inside:avoid;page-break-inside:avoid;border-bottom:1px dotted #c9cfcb;
    padding-bottom:12px;margin-bottom:14px}
  .behavior h3{font-size:16px;margin:0 0 5px}
  .bnum{color:var(--accent);font-weight:700}
  .ex{font-family:system-ui,sans-serif;font-size:11px;font-weight:400;color:var(--value)}
  .tags{font-family:system-ui,sans-serif;font-size:10px;letter-spacing:.04em;
    text-transform:uppercase;margin:0 0 6px;display:flex;flex-wrap:wrap;gap:5px}
  .tag{border:1px solid currentColor;border-radius:3px;padding:1px 5px}
  .tag.v{color:var(--value)} .tag.c{color:var(--category)}
  .detail{margin-top:7px;font-size:12.5px;color:var(--soft)}
  .detail ul{margin:2px 0 0;padding-left:16px}
  .detail p{margin:2px 0 0}
  .dlabel{font-family:system-ui,sans-serif;font-size:9.5px;letter-spacing:.06em;
    text-transform:uppercase;color:var(--accent);display:block}
  .toolbar{max-width:820px;margin:18px auto 0;display:flex;gap:10px;justify-content:flex-end;
    font-family:system-ui,sans-serif}
  .toolbar button{font:inherit;font-size:13px;padding:8px 14px;border-radius:4px;
    border:1px solid var(--line);background:#fff;cursor:pointer}
  footer{margin-top:26px;font-family:system-ui,sans-serif;font-size:10.5px;color:var(--muted)}
  @media print{
    body{background:#fff}.toolbar{display:none}
    .sheet{box-shadow:none;margin:0;padding:0;max-width:none}
    @page{margin:16mm}
  }
</style></head>
<body>
<div class="toolbar"><button onclick="window.print()">Print or save as PDF</button></div>
<div class="sheet">
  <header>
    <h1>${esc(org.name)}</h1>
    ${org.subtitle ? `<div class="sub">${esc(org.subtitle)}</div>` : ''}
    ${org.creed ? `<p class="creed">${esc(org.creed)}</p>` : ''}
  </header>

  <div class="cols">
    <div><h2>Shared purpose/mission</h2><p>${esc(org.mission)}</p></div>
    <div><h2>Vision/Where we are going</h2><p>${esc(org.vision)}</p></div>
  </div>

  <h2>Values</h2>
  <ul class="values">
    ${values.map((v) => `<li><strong>${esc(v.name)}.</strong> ${esc(v.description)}${mark(v)}</li>`).join('')}
  </ul>

  <h2>${esc(term.Many)}</h2>
  ${behaviors.map((b) => `
    <div class="behavior">
      <h3><span class="bnum">${num(b.number)}.</span> ${esc(b.title)}${mark(b)}</h3>
      <div class="tags">
        ${b.values.map((v) => `<span class="tag v">${esc(v.name)}</span>`).join('')}
        ${showCats ? categoriesOf(b).map((c) => `<span class="tag c">${esc(c)}</span>`).join('') : ''}
      </div>
      <p>${esc(b.description)}</p>
      ${full ? [
        line(b.quick_tip, 'Try this'),
        list(b.coaching_tips, 'Coaching tips'),
        list(b.teaching_points, 'Teaching points'),
        list(b.questions, 'Questions for discussion'),
        line(b.failure_state, 'When we miss'),
        line(b.hard_rule, 'The rule that makes it real')
      ].join('') : ''}
    </div>`).join('')}

  <footer>${esc(org.name)} culture portal${full ? ', full handout' : ''} &nbsp;/&nbsp; ${fmtDay()}</footer>
</div>
</body></html>`;

  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(html);
  w.document.close();
}

/**
 * Your week, first on Home (R11.3): what is waiting on you, what is due by
 * Sunday, someone to thank, and one pattern worth raising. The Monday email
 * says the same thing, from the same place. A × closes a row for good.
 */
function WaitingStack({ ctx }) {
  const [w, setW] = useState(null);
  const labels = labelsFor(ctx.org);
  useEffect(() => {
    if (ctx.pending) return undefined;   // asked once, when the items are in
    let live = true;
    const load = () => myWeek(ctx.org.id).then((x) => live && setW(x)).catch(() => live && setW(null));
    // Items and counts often change together: read once for both.
    const t = setTimeout(load, 250);
    window.addEventListener('cp-week', load);
    return () => { live = false; clearTimeout(t); window.removeEventListener('cp-week', load); };
  }, [ctx.org.id, ctx.pending, ctx.items, ctx.counts, ctx.activity?.recognitions]);
  if (!w) return null;
  const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
  const open = (id, action = null) => { if (action) window.__cpPending = { kind: 'item', id, action }; fire('cp-item', { id }); };
  const close = (key, patch) => { setW({ ...w, ...patch }); dismissNotice(key).catch(() => {}); };
  // Only the kinds the organization keeps: My commitments has no tab for the others.
  const due = dueNotices(w.due.filter((x) => keepsKind(ctx.org, x.kind)), labels);
  const DUE_TAB = { commitment: 'owe', rock: 'rocks', issue: 'issues' };
  const rows = [
    ...w.weigh.map((x) => ({ key: `w-${x.id}`, text: <>Weigh in on <b>{x.title}</b>{x.until ? ` by ${fmtDay(x.until)}` : ''}</>, label: 'Weigh in',
      go: () => (x.kind === 'item' ? open(x.id, 'proposals') : fire('cp-open', { kind: x.kind, id: x.id, action: 'proposals' })) })),
    ...w.choose.map((x) => ({ key: `c-${x.id}`, text: <>{x.n} {x.n === 1 ? 'proposal' : 'proposals'} on <b>{x.title}</b> {x.n === 1 ? 'is' : 'are'} waiting for you to choose</>, label: 'Choose', go: () => open(x.id, 'choose') })),
    ...w.check.map((x) => ({ key: `k-${x.id}`, text: <>Did it work? You decided <b>{x.title}</b></>, label: 'Check it', go: () => open(x.id) })),
    ...due.map((d) => (d.item
      ? { key: `due-${d.kind}`, text: <><b>{d.item.title}</b> {d.item.late ? 'was due' : 'is due'} {fmtDay(d.item.due)}</>, label: 'Open', go: () => open(d.item.id) }
      : { key: `due-${d.kind}`, text: <><b>{d.mine}</b>{d.rest}</>, label: 'See them', go: () => ctx.goto('mine', { mine: DUE_TAB[d.kind] }) })),
    ...w.thank.map((x) => ({ key: `t-${x.id}`, soft: true, text: <><b>{x.name}</b> {x.kind === 'issue' ? `solved the ${labels.issue.one.toLowerCase()} you raised, ` : 'finished what you asked for, '}<b>{x.title}</b></>, label: 'Recognize',
      go: () => fire('cp-recognize', { seed: thankSeed({ id: x.id, kind: x.kind, title: x.title, behavior_ids: x.behavior ? [x.behavior] : [] }, x.who) }),
      close: () => close(`thank:item:${x.id}`, { thank: w.thank.filter((y) => y.id !== x.id) }) })),
    w.pattern && keepsKind(ctx.org, 'issue') && { key: 'p', soft: true, text: w.pattern.kind === 'rock' ? <><b>{w.pattern.title}</b> has been at risk {w.pattern.n} weeks running. Worth raising?</> : <>The date on <b>{w.pattern.title}</b> has moved {w.pattern.n} times. Worth raising?</>,
      label: `Raise ${aAn(labels.issue.one.toLowerCase())}`, go: () => fire('cp-new-item', { seed: { kind: 'issue', level: 'org', parent_id: w.pattern.id } }),
      close: () => close(`pattern:${w.pattern.id}`, { pattern: null }) },
    // Only repeated issues: a database from before R12.1 may still send a behavior here.
    ...(w.more ?? []).filter((x) => x.kind === 'issue').map((x) => ({ key: x.key, soft: true,
      text: <><b>{x.title}</b> has come up in {x.n} sessions and is still open.</>,
      label: 'Open it',
      go: () => open(x.id),
      close: () => close(x.key, { more: w.more.filter((y) => y.key !== x.key) }) }))
  ].filter(Boolean);
  if (!rows.length) return null;
  return (
    <section className="waitstack" aria-label="Your week">
      <div className="sectionhead"><h2>Your week</h2></div>
      {rows.map((r) => (
        <div key={r.key} className="waitrow">
          <span>{r.text}</span>
          <span className="waitacts">
            <button type="button" className={`btn small${r.soft ? ' ghost' : ''}`} onClick={r.go}>{r.label}</button>
            {r.close && <button type="button" className="dismissx" aria-label="Close, and don't show this again" title="Don't show this again" onClick={r.close}>×</button>}
          </span>
        </div>
      ))}
    </section>
  );
}

/** The behavior of the week's newest ideas, one question, and the way to add one. */
function WeekIdeas({ ctx, b }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    let live = true;
    behaviorIdeas(b.id).then((x) => { if (live) setList(x); }).catch(() => {});
    return () => { live = false; };
  }, [b.id]);
  const asked = list.find((x) => x.part === 'question');
  const newest = list.filter((x) => x !== asked).slice(0, 3);
  const question = asked?.body ?? questionOfWeek(b.questions);
  const add = () => { ctx.openBehavior(b.id); sendThread('behavior', b.id, 'idea'); };
  return (
    <div className="weekideas">
      {newest.length > 0 && <ul>{newest.map((x) => <li key={x.id}>{x.body} <span className="meta">{personName(ctx, x.user_id)}, {PARTS[x.part].one}</span></li>)}</ul>}
      {question && <p><b>To talk about:</b> {question}</p>}
      <button type="button" className="xlink" onClick={add}>Add an idea</button>
    </div>
  );
}
