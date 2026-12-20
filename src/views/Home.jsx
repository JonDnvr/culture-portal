import React, { useState } from 'react';
import { N, Tag } from '../components/ui.jsx';
import HomeBadges from './HomeBadges.jsx';
import { ListSocial, sendThread } from '../components/ListSocial.jsx';
import { cadenceOf, rotationNote, UNIT } from '../lib/gamify.js';
import { categoriesOf, inCategory } from '../lib/categories.js';
import { fmtDay } from '../lib/dates.js';

export default function Home({ ctx }) {
  const { org, behaviors, values, goto, openBehavior, term, showCats, categories } = ctx;
  const [openValue, setOpenValue] = useState(null);
  const [openCat, setOpenCat] = useState(null);
  const week = behaviors.find((b) => b.id === org.weekly_behavior_id) ?? behaviors[0];

  return (
    <>
      <div className="dateline">Week of {new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</div>
      <h1 className="pagetitle">{org.name}</h1>
      <p className="lede">{org.creed}</p>
      {org.has_example_content && (
        <div className="notice examplenotice">
          Some of this is example content, marked with an Example tag. Edit a value or
          a {term.one} to make it yours
          {ctx.canEdit ? (
            <>, or <button className="linkbtn" onClick={() => goto('admin', { tab: 'about' })}>clear the rest from Admin</button>.</>
          ) : '. An admin or the culture champion can clear the rest.'}
        </div>
      )}

      <WaitingStack ctx={ctx} />

      {week && (
        <section>
          <div className="sectionhead"><h2>{UNIT[cadenceOf(org).kind].this.replace(/^./, (c) => c.toUpperCase())}</h2><span className="note">{rotationNote(cadenceOf(org))}</span></div>
          <div className="bigcard">
            <div className="kicker"><N n={week.number} dot={false} />{showCats && categoriesOf(week).length ? ` / ${categoriesOf(week).join(', ')}` : ''} / {week.values.map((v) => v.name).join(', ')}</div>
            <h2><button type="button" className="xlink themetitle" onClick={() => openBehavior(week.id)}>{week.title}</button></h2>
            <p className="desc">{week.description}</p>
            <div className="fcardsocial hasquick showquick alwayssocial"><ListSocial ctx={ctx} kind="behavior" id={week.id} title={week.title} onOpen={(id, a) => { openBehavior(id); if (a) sendThread('behavior', id, a); }} /></div>
            <div className="btnrow">
              <button className="btn" onClick={() => goto('cadence')}>Practice it</button>
              <button className="btn ghost" onClick={() => openBehavior(week.id)}>Full {term.one}</button>
            </div>
          </div>
        </section>
      )}

      <HomeBadges ctx={ctx} />

      <section>
        <div className="sectionhead"><h2>Purpose</h2></div>
        <div className="block"><h4>Shared purpose/mission</h4><p>{org.mission}</p></div>
        <div className="block"><h4>Vision/Where we are going</h4><p>{org.vision}</p></div>
      </section>

      <section>
        <div className="sectionhead"><h2>Values</h2><span className="note">Each one carried by {term.many}</span></div>
        <div className="vgrid">
          {values.map((v) => {
            const carried = behaviors.filter((b) => b.values.some((x) => x.id === v.id));
            const open = openValue === v.id;
            return (
              <div key={v.id} className="vcard boxed">
                <h3>{v.name}</h3>
                {v.is_example && <div className="tagrow"><Tag type="warn">Example</Tag></div>}
                <p>{v.description}</p>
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
          The handout is the one-line-per-{term.one} version for a meeting. The full handout adds
          the coaching tips, teaching points, discussion questions, failure state and rule, for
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
                    {term.Many} ({inCat.length}) {open ? '▴' : '▾'}
                  </button>
                  {open && (
                    <ul className="vlist">
                      {inCat.map((b) => (
                        <li key={b.id}>
                          <button className="linkbtn" onClick={() => openBehavior(b.id)}><N n={b.number} /> {b.title}</button>
                        </li>
                      ))}
                      {!inCat.length && <li className="quiet">No {term.one} carries {c.name} yet. Pick it on a {term.one}'s edit form.</li>}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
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

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(org.name)} — ${esc(term.many)}${full ? ', full' : ''}</title>
<style>
  :root{
    --ink:#151A18;--soft:#3E4A46;--muted:#5F6C67;--line:#D4DAD6;
    --accent:${esc(org.accent || '#9C7A3C')};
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
    ${values.map((v) => `<li><strong>${esc(v.name)}.</strong> ${esc(v.description)}</li>`).join('')}
  </ul>

  <h2>${esc(term.Many)}</h2>
  ${behaviors.map((b) => `
    <div class="behavior">
      <h3><span class="bnum">${num(b.number)}.</span> ${esc(b.title)}</h3>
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

/** What is waiting on you, first on Home (R10.8): rounds you were asked to weigh in on, and proposals for you to choose. */
function WaitingStack({ ctx }) {
  const counts = ctx.counts ?? {};
  const items = ctx.items ?? [];
  const open = (id, action) => { window.__cpPending = { kind: 'item', id, action }; window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } })); };
  const asked = Object.entries(counts).filter(([, c]) => c.round?.asked && !c.round.mine)
    .map(([id, c]) => ({ it: items.find((i) => i.id === id), c })).filter((x) => x.it);
  const choose = items.filter((i) => i.owner_id === ctx.userId && i.state === 'open' && ['issue', 'goal', 'rock'].includes(i.kind)
    && (counts[i.id]?.proposals ?? 0) > 0 && (!counts[i.id]?.round || new Date(counts[i.id].round.until).getTime() <= Date.now()));
  if (!asked.length && !choose.length) return null;
  return (
    <section className="waitstack" aria-label="Waiting on you">
      <div className="sectionhead"><h2>Waiting on you</h2></div>
      {asked.map(({ it, c }) => (
        <div key={`a-${it.id}`} className="waitrow">
          <span>Weigh in on <b>{it.title}</b>{c.round.until ? ` by ${fmtDay(c.round.until)}` : ''}</span>
          <button type="button" className="btn small" onClick={() => open(it.id, 'proposals')}>Weigh in</button>
        </div>
      ))}
      {choose.map((it) => (
        <div key={`c-${it.id}`} className="waitrow">
          <span>{counts[it.id].proposals} {counts[it.id].proposals === 1 ? 'proposal' : 'proposals'} on <b>{it.title}</b> {counts[it.id].proposals === 1 ? 'is' : 'are'} waiting for you to choose</span>
          <button type="button" className="btn small" onClick={() => open(it.id, 'choose')}>Choose</button>
        </div>
      ))}
    </section>
  );
}
