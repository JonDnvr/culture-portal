import React, { useEffect, useState } from 'react';
import { ListSocial, clickOpen } from '../components/ListSocial.jsx';
import {
  createStory, createRecognition, shareStoryByEmail, shareRecognitionByEmail, shareAwardByEmail, shareRecordByEmail, readRecordForShare,
  updateStory, updateRecognition, listTeamEmails, draftRecognition
} from '../lib/api.js';
import { RecordActions, FormButtons, FileEditor, formMode } from '../components/records.jsx';
import { DraftsPanel, RecordEditor } from './RecordEditor.jsx';
import { N, Tag, BehaviorTag, Modal, Avatar, findPerson, useToast, CheckOption, Empty } from '../components/ui.jsx';
import PersonPicker from '../components/PersonPicker.jsx';
import { GoldStar, Crest } from '../components/badges.jsx';
import { useListTools, MoreButton, searchable, behaviorWords, behaviorPicks, ListBar, ALL } from '../components/listTools.jsx';
import { inCategory, categoriesOfValues } from '../lib/categories.js';
import { onTeamAt } from '../lib/gamify.js';
import { plainText } from '../lib/format.js';
import { RichTextArea, Rich } from '../components/RichText.jsx';
import { storyAbout, aboutWords } from '../lib/ties.js';
import Recipients, { splitAddresses } from '../components/Recipients.jsx';
import { fmtDay } from '../lib/dates.js';
import { sendLink } from '../lib/socialActions.js';
import { recordLink } from '../lib/socialKinds.js';

const PREVIEW = 260;

import { tagWord } from '../lib/drafts.js';
import { Attachments } from '../components/Attachments.jsx';

const byIdExample = (ctx, id) => !!ctx.behaviors.find((b) => b.id === id)?.is_example;

/** The tag for what a story is about: its behavior, or the Purpose, Vision, a value or a theme. */
export function StoryTag({ ctx, story }) {
  const a = storyAbout(ctx, story);
  if (!a) return null;
  if (a.kind === 'behavior') return <BehaviorTag behavior={a.behavior} onClick={() => ctx.openBehavior(a.behavior.id)} />;
  if (a.kind === 'value') return <Tag type="value">{a.name ?? a.title}</Tag>;
  if (a.kind === 'theme') return <Tag type="system" onClick={() => ctx.goto('execute')}>Theme: {a.title}</Tag>;
  return <Tag type="category" title={a.text || undefined}>{a.title}</Tag>;
}

/** First 260 characters; `more` says it was cut. */
function preview(text = '') {
  const clean = plainText(text).trim();
  return clean.length > PREVIEW
    ? { text: clean.slice(0, PREVIEW).trimEnd() + '…', more: true }
    : { text: clean, more: false };
}


/** Under each card: open it, or send it. */
function CardButtons({ onOpen, onShare }) {
  return (
    <div className="btnrow">
      <button className="btn small" onClick={onOpen}>Open</button>
      <button className="btn ghost small" onClick={onShare}>Email it</button>
    </div>
  );
}

export default function Connection({ ctx }) {
  const [tab, setTab] = useState('recognition');
  return (
    <>
      <div className="dateline">{ctx.term.Many} named out loud, and the record of them happening</div>
      <h1 className="pagetitle">Recognize</h1>
      <p className="lede">Recognize greatness and build beliefs.</p>
      <div className="tabs">
        <button className="tab" aria-pressed={tab === 'recognition'} onClick={() => setTab('recognition')}>Recognition</button>
        <button className="tab" aria-pressed={tab === 'stories'} onClick={() => setTab('stories')}>Stories</button>
        <button className="tab" aria-pressed={tab === 'good'} onClick={() => setTab('good')}>Seen in Action</button>
      </div>
      {tab === 'recognition' && <Recognition ctx={ctx} />}
      {tab === 'stories' && <Stories ctx={ctx} />}
      {tab === 'good' && <WhatsGood ctx={ctx} />}
    </>
  );
}

function useFilter(ctx, rows) {
  const [value, setValue] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [behavior, setBehavior] = useState(ALL);
  const [archived, setArchived] = useState(false);
  const byId = Object.fromEntries(ctx.behaviors.map((b) => [b.id, b]));
  const valueName = Object.fromEntries((ctx.values ?? []).map((v) => [v.id, v.name]));

  const filtered = rows.filter((r) => {
    if (r.archived && !archived) return false;
    const b = byId[r.behavior_id];
    if (behavior !== ALL && r.behavior_id !== behavior) return false;
    if (category !== ALL && (!b || !inCategory(b, category))) return false;
    // A story about a value matches that value without a behavior.
    if (value !== ALL && !(b ? b.values.some((v) => v.name === value) : r.tie === 'value' && valueName[r.value_id] === value)) return false;
    return true;
  });

  return { value, setValue, category, setCategory, behavior, setBehavior, archived, setArchived, filtered };
}

/* ----------------------------------------------------------------- stories */

// Was this person on the team when the record was made?
const wasOn = (ctx, id, name, teamId, at) => onTeamAt(findPerson(ctx.people, { id, name }), teamId, at);

export function Stories({ ctx }) {
  const { openRecord, activity, term } = ctx;
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const f = useFilter(ctx, activity.stories);
  const tools = useListTools({
    ctx, rows: f.filtered,
    onTeam: (s, teamId) => wasOn(ctx, s.author_id, s.author_name, teamId, s.created_at),
    text: (s) => searchable(ctx, [s.author_name, s.body, fmtDay(s.created_at),
      behaviorWords(ctx.behaviors.find((b) => b.id === s.behavior_id)), aboutWords(ctx, s)])
  });

  return (
    <section>
      <div className="sectionhead">
        <h2>Stories</h2>
        <span className="note">
          <button type="button" className="capadd" onClick={() => setModal({ kind: 'add' })}>+ Story</button>
        </span>
      </div>
      <DraftsPanel ctx={ctx} kind="story" title="Your draft stories" />
      <ListBar q={tools.q} setQ={tools.setQ} placeholder={`Search stories: a name, a word, a ${term.one}`} rows picks={behaviorPicks(ctx, f, tools)}
        shows={[{ label: 'Archived', on: f.archived, set: f.setArchived }]}
        shown={tools.total} total={activity.stories.filter((s) => f.archived || !s.archived).length} />

      <div className="feed">
        {tools.shown.map((s) => {
          const p = preview(s.body);
          return (
            <div key={s.id} className="post recrow" {...clickOpen(() => openRecord('story', s.id))}>
              <span className="who who2">
                <Avatar person={findPerson(ctx.people, { id: s.author_id, name: s.author_name })} name={s.author_name} size={22} />
                {s.author_name}
                <StoryTag ctx={ctx} story={s} />
              </span>
              <span className="when">{fmtDay(s.created_at)}</span>
              <div className="recbody">{p.more ? <p>{p.text}</p> : <Rich text={s.body} />}</div>
              <div className="recmore">
              <Attachments files={s.story_attachments ?? []} compact />
              {(byIdExample(ctx, s.behavior_id) || s.archived) && <div className="tagrow">
                {byIdExample(ctx, s.behavior_id) && <Tag type="warn">{tagWord(ctx.org)}</Tag>}
                {s.archived && <Tag type="warn">Archived</Tag>}
              </div>}
              <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="story" id={s.id} title={s.title ?? ''} /></div>
              <CardButtons onOpen={() => openRecord('story', s.id)} onShare={() => setModal({ kind: 'share', story: s })} />
              </div>
            </div>
          );
        })}
        {!tools.shown.length && (activity.stories.length
          ? <Empty match onClear={() => { f.setValue(ALL); f.setCategory(ALL); f.setBehavior(ALL); f.setArchived(false); tools.setQ(''); }} />
          : <Empty action={<button type="button" className="capadd" onClick={() => setModal({ kind: 'add' })}>+ Story</button>}>No stories yet. A story is what happened when someone lived a {term.one}, told so others can see it.</Empty>)}
      </div>
      <MoreButton tools={tools} />

      {modal?.kind === 'add' && (
        <PostForm ctx={ctx} kind="story" onClose={() => setModal(null)} toast={toast}
          onDone={() => setModal(null)} />
      )}
      {modal?.kind === 'edit' && (
        <RecordEditor ctx={ctx} kind="story" row={modal.row} toast={toast}
          onClose={() => setModal(null)} onDone={() => setModal(null)} />
      )}
      {modal?.kind === 'share' && (
        <ShareDialog ctx={ctx} kind="story" record={modal.story} onClose={() => setModal(null)} toast={toast} />
      )}
    </section>
  );
}

/* ------------------------------------------------------------- recognition */

/**
 * An award as it appears among recognition: who gave which award to
 * whom, with the names of the Values it stands for and the 6Cs of their behaviors.
 */
function awardItem(ctx, g) {
  const byValue = Object.fromEntries(ctx.values.map((v) => [v.id, v]));
  const vals = (g.award?.valueIds ?? []).map((id) => byValue[id]).filter(Boolean);
  return {
    kind: 'award', id: g.id, row: g, at: g.granted_at, title: g.award?.name ?? 'Award',
    by: g.granted_by_name, byId: g.granted_by, text: g.citation,
    to: g.team_id ? `${g.recipient_name} team` : g.recipient_name, toId: g.recipient_user_id, team: g.team_id,
    // An award has no behavior: it carries the Cs of the behaviors linked to its Values.
    valueNames: vals.map((v) => v.name), valueCats: categoriesOfValues(ctx.behaviors, g.award?.valueIds)
  };
}

function Recognition({ ctx }) {
  const { openBehavior, openRecord, activity, grants, term } = ctx;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [sharing, setSharing] = useState(null);
  const [openAward, setOpenAward] = useState(null);
  const toast = useToast();
  const f = useFilter(ctx, activity.recognitions);
  const [shows, setShows] = useState({ recognition: true, award: true });
  const show = (k) => (v) => setShows((s) => ({ ...s, [k]: v }));

  // awards are recognition too, so they list here with their star. An
  // award has no behavior: a behavior filter leaves it out, and the value and
  // category filters read the Values it stands for.
  const awards = (shows.award ? grants ?? [] : []).filter((g) => f.archived || !g.archived).map((g) => awardItem(ctx, g)).filter((a) => {
    if (f.behavior !== ALL) return false;
    if (f.value !== ALL && !a.valueNames.includes(f.value)) return false;
    if (f.category !== ALL && !a.valueCats.includes(f.category)) return false;
    return true;
  });
  const rows = [...(shows.recognition ? f.filtered : []).map((r) => ({ kind: 'recognition', id: r.id, at: r.created_at, r })), ...awards]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const tools = useListTools({
    ctx, rows,
    onTeam: (x, teamId) => x.kind === 'award'
      ? x.team === teamId || wasOn(ctx, x.byId, x.by, teamId, x.at) || (!!x.toId && wasOn(ctx, x.toId, x.to, teamId, x.at))
      : wasOn(ctx, x.r.author_id, x.r.author_name, teamId, x.r.created_at)
        || wasOn(ctx, x.r.recipient_user_id, x.r.recipient, teamId, x.r.created_at),
    text: (x) => x.kind === 'award'
      ? searchable(ctx, ['Award', x.title, x.by, x.to, x.text, x.valueNames, fmtDay(x.at)])
      : searchable(ctx, [x.r.author_name, x.r.recipient, x.r.title, x.r.body,
        fmtDay(x.r.created_at), behaviorWords(ctx.behaviors.find((b) => b.id === x.r.behavior_id))])
  });

  return (
    <section>
      <div className="sectionhead">
        <h2>Recognition</h2>
        <span className="note">
          <button type="button" className="capadd" onClick={() => setAdding(true)}>+ Recognition</button>
        </span>
      </div>
      <DraftsPanel ctx={ctx} kind="recognition" title="Your draft recognition" />
      <ListBar q={tools.q} setQ={tools.setQ} placeholder={`Search recognition: a name, a title, a ${term.one}`} rows picks={behaviorPicks(ctx, f, tools)}
        shows={[
          { label: 'Recognition', on: shows.recognition, set: show('recognition'), def: true },
          { label: 'Awards', on: shows.award, set: show('award'), def: true },
          { label: 'Archived', on: f.archived, set: f.setArchived }
        ]}
        shown={tools.total} total={activity.recognitions.filter((r) => f.archived || !r.archived).length + (grants ?? []).filter((g) => f.archived || !g.archived).length} />

      <div className="feed">
        {tools.shown.map((x) => {
          if (x.kind === 'award') {
            const p = preview(x.text ?? '');
            return (
              <div key={`award-${x.id}`} className="post recrow" {...clickOpen(() => setOpenAward(x))}>
                <span className="who who2">
                  <Avatar person={findPerson(ctx.people, { id: x.byId, name: x.by })} name={x.by} size={22} />
                  {x.by} gave an award to
                  <Avatar person={findPerson(ctx.people, { id: x.toId, name: x.to })} name={x.to} size={22} />
                  {x.to}
                  <Tag type="value">Award</Tag>
                  {x.valueNames.map((n) => <Tag key={n} type="value">{n}</Tag>)}
                </span>
                <span className="when">{fmtDay(x.at)}</span>
                <p className="rectitle"><Crest height={18} pips={Math.max(1, x.valueNames.length)} /> {x.title}</p>
                {p.text && <div className="recbody"><p>{p.text}</p></div>}
                <div className="recmore">
                <Attachments files={x.row.attachments ?? []} compact />
                {(x.row.is_example || x.row.archived) && <div className="tagrow">
                  {x.row.is_example && <Tag type="warn">Example</Tag>}
                  {x.row.archived && <Tag type="warn">Archived</Tag>}
                </div>}
                <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="award" id={x.id} title={x.title ?? ''} /></div>
                <CardButtons onOpen={() => setOpenAward(x)} onShare={() => setSharing(x)} />
                </div>
              </div>
            );
          }
          const r = x.r;
          const p = preview(r.body);
          return (
            <div key={r.id} className="post recrow" {...clickOpen(() => openRecord('recognition', r.id))}>
              <span className="who who2">
                <Avatar person={findPerson(ctx.people, { id: r.author_id, name: r.author_name })} name={r.author_name} size={22} />
                {r.author_name} recognized
                <Avatar person={findPerson(ctx.people, { id: r.recipient_user_id, name: r.recipient })} name={r.recipient} size={22} />
                {r.recipient}
                <BehaviorTag behavior={r.behaviors} onClick={() => openBehavior(r.behaviors.id)} />
              </span>
              <span className="when">{fmtDay(r.created_at)}</span>
              {r.title && (
                <p className="rectitle">{r.recipient_user_id && <GoldStar size={16} />} {r.title}</p>
              )}
              <div className="recbody">{p.more ? <p>{p.text}</p> : <Rich text={r.body} />}</div>
              <div className="recmore">
              <Attachments files={r.attachments ?? []} compact />
              {(byIdExample(ctx, r.behavior_id) || r.archived) && <div className="tagrow">
                {byIdExample(ctx, r.behavior_id) && <Tag type="warn">{tagWord(ctx.org)}</Tag>}
                {r.archived && <Tag type="warn">Archived</Tag>}
              </div>}
              <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind="recognition" id={r.id} title={r.title ?? r.recipient ?? ''} extra={{ behaviorId: r.behavior_id, body: r.body }} /></div>
              <CardButtons onOpen={() => openRecord('recognition', r.id)} onShare={() => setSharing(r)} />
              </div>
            </div>
          );
        })}
        {!tools.shown.length && (activity.recognitions.length || (grants ?? []).length
          ? <Empty match onClear={() => { f.setValue(ALL); f.setCategory(ALL); f.setBehavior(ALL); f.setArchived(false); setShows({ recognition: true, award: true }); tools.setQ(''); }} />
          : <Empty action={<button type="button" className="capadd" onClick={() => setAdding(true)}>+ Recognition</button>}>No recognition yet. Name someone who lived a {term.one}, and what it changed.</Empty>)}
      </div>
      <MoreButton tools={tools} />

      {adding && (
        <PostForm ctx={ctx} kind="recognition" onClose={() => setAdding(false)} toast={toast}
          onDone={() => setAdding(false)} />
      )}
      {editing && (
        <RecordEditor ctx={ctx} kind={editing.kind} row={editing.row} toast={toast}
          onClose={() => setEditing(null)} onDone={() => setEditing(null)} />
      )}
      {sharing && sharing.kind === 'award' && (
        <ShareRecord ctx={ctx} kind="award" id={sharing.id} onClose={() => setSharing(null)} toast={toast}
          summary={<>
            <p className="rectitle"><Crest height={18} pips={Math.max(1, (sharing.valueNames ?? []).length)} /> {sharing.title}</p>
            <p className="quiet">{sharing.by} gave {sharing.title} to {sharing.to}. {preview(sharing.text ?? '').text}</p>
          </>} />
      )}
      {sharing && sharing.kind !== 'award' && (
        <ShareDialog ctx={ctx} kind="recognition" record={sharing} onClose={() => setSharing(null)} toast={toast} />
      )}
      {openAward && <AwardDetail ctx={ctx} award={openAward} onEdit={(row) => { setOpenAward(null); setEditing({ kind: 'award', row }); }} onClose={() => setOpenAward(null)} />}
    </section>
  );
}

/** Say what you saw in a sentence; Miles fills in the form below. Nothing is posted until you post it. */
function TellMiles({ ctx, toast, onDraft }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('Or fill it in yourself below.');
  async function go() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const d = await draftRecognition(ctx.org.id, text.trim());
      onDraft(d);
      setSaid(d.recipientId ? 'Filled in below. Check it, then post it.' : 'Filled in below. Choose who it was, then post it.');
      setText('');
    } catch (e) { toast(e.message); }
    setBusy(false);
  }
  return (
    <div className="tellmiles">
      <label className="fl" htmlFor="tell-miles"><img className="milesmini" src="/miles.webp" alt="" /> Tell Miles what you saw</label>
      <div className="milesask">
        <input id="tell-miles" type="text" className="field" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Sam called the client before the date slipped" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
        <button type="button" className="btn small" disabled={busy || !text.trim()} onClick={go}>{busy ? 'Drafting…' : 'Fill it in'}</button>
      </div>
      <span className="meta" role="status">{said}</span>
    </div>
  );
}

/*
 * One form for both, since they differ only by the recipient field. With
 * `initial` it edits that record; a draft can be saved again or published.
 */
export function PostForm({ ctx, kind, initial = null, seed = null, onClose, onDone, toast }) {
  const { org, behaviors, people, teams, userId, term, values = [] } = ctx;
  const isRecognition = kind === 'recognition';
  const mode = formMode(initial);
  // Recognition starts with no behavior chosen, so nobody posts to the
  // first one on the list by accident.
  const [f, setF] = useState(() => initial
    ? { behaviorId: initial.behavior_id ?? '', recipientId: initial.recipient_user_id ?? '', title: initial.title ?? '', body: initial.body ?? '', files: [], notify: !!initial.notify_team,
      tie: initial.tie ?? '', valueId: initial.value_id ?? '', themeId: initial.theme_id ?? '' }
    : { behaviorId: isRecognition ? '' : behaviors[0]?.id, recipientId: '', title: '', body: '', files: [], notify: true, tie: '', valueId: '', themeId: '',
      // A suggestion (from a meeting transcript): who and what, for the person to finish and post.
      ...(seed ? { recipientId: seed.recipientId ?? '', title: seed.title ?? '', body: seed.body ?? '', behaviorId: seed.behaviorId ?? (isRecognition ? '' : behaviors[0]?.id) } : {}) });
  // A story can be about a behavior, or the Purpose, the Vision, a value or a theme.
  const themes = (ctx.strategy?.themes ?? []).filter((t) => t.active || t.id === f.themeId);
  const ties = isRecognition ? [] : [
    ['', `A ${term.one}`],
    (org.mission || f.tie === 'purpose') && ['purpose', 'Our purpose'],
    (org.vision || f.tie === 'vision') && ['vision', 'Our vision'],
    (values.length || f.tie === 'value') && ['value', 'A value'],
    (themes.length || f.tie === 'theme') && ['theme', 'A theme']
  ].filter(Boolean);
  const tie = isRecognition ? '' : f.tie;
  const [removeIds, setRemoveIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const existing = initial ? (initial.story_attachments ?? initial.attachments ?? []) : [];
  // Anyone in the organization except whoever wrote it. The gold star lands on their wall.
  const author = initial?.author_id ?? userId;
  const candidates = (people ?? [])
    .filter((p) => p.in_org !== false && p.user_id !== author)
    .slice().sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? ''));
  const teamName = (id) => teams.find((t) => t.id === id)?.name;
  // Older recognition named someone by typing; editing it keeps that name
  // unless a person is chosen.
  const typedOnly = !!initial && isRecognition && !initial.recipient_user_id;

  async function save(asDraft) {
    if (isRecognition && !f.recipientId && !typedOnly) return toast('Choose the person you are recognizing.');
    if (isRecognition && !f.title.trim()) return toast('Give it a title: a short line saying what they did.');
    if (tie === 'value' && !f.valueId) return toast('Choose the value this was.');
    if (tie === 'theme' && !f.themeId) return toast('Choose the theme this was.');
    if (!tie && !f.behaviorId) return toast(`Choose the ${term.one} this was.`);
    if (!f.body.trim()) return toast('Describe what happened first.');
    setBusy(true);
    const isDraft = mode === 'published' ? undefined : asDraft;
    // Whether to offer the team email: saved with a draft, asked for once on publishing.
    const notifyTeam = mode === 'published' ? undefined : f.notify;
    let saved = null;
    try {
      const who = candidates.find((p) => p.user_id === f.recipientId);
      if (initial && isRecognition) {
        saved = await updateRecognition(initial.id, {
          behaviorId: f.behaviorId, title: f.title.trim(), body: f.body.trim(), isDraft, notifyTeam,
          ...(f.recipientId ? { recipientUserId: f.recipientId, recipient: who?.display_name ?? initial.recipient } : {}),
          addFiles: f.files, removeFileIds: removeIds
        });
      } else if (initial) {
        saved = await updateStory(initial.id, {
          behaviorId: f.behaviorId, tie, valueId: f.valueId, themeId: f.themeId, body: f.body.trim(), isDraft, notifyTeam, addFiles: f.files, removeFileIds: removeIds
        });
      } else if (isRecognition) {
        saved = await createRecognition(org.id, {
          behaviorId: f.behaviorId, recipientUserId: f.recipientId, recipient: who?.display_name ?? '',
          title: f.title.trim(), body: f.body.trim(), authorName: org.displayName, files: f.files, isDraft: asDraft,
          notifyTeam, from: seed?.from
        });
      } else {
        saved = await createStory(org.id, {
          behaviorId: f.behaviorId, tie, valueId: f.valueId, themeId: f.themeId, body: f.body.trim(), authorName: org.displayName, files: f.files, isDraft: asDraft,
          notifyTeam, from: seed?.from
        });
      }
      const noun = isRecognition ? 'Recognition' : 'Story';
      toast(mode === 'published' ? 'Changes saved.'
        : asDraft ? 'Saved as a draft. Publish it from your top account dropdown.'
          : isRecognition ? 'Recognition posted.' : mode === 'draft' ? `${noun} published.` : 'Story added.');
      await ctx.refreshActivity();
      onDone();
      // Published just now (not a later edit), with the box ticked: offer the email.
      if (!asDraft && mode !== 'published' && f.notify && saved?.id) offerTeamShare(kind, saved);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  const title = initial
    ? (isRecognition ? (mode === 'draft' ? 'Draft recognition' : 'Edit recognition') : (mode === 'draft' ? 'Draft story' : 'Edit story'))
    : (isRecognition ? 'Recognize someone' : 'New story');

  return (
    <Modal title={title} onClose={onClose} wide
      footer={<FormButtons mode={mode} busy={busy} onCancel={onClose} onSave={save}
        publishLabel={isRecognition ? 'Post recognition' : 'Post story'} />}>
      {initial && initial.author_id !== userId && (
        <p className="notice">You are editing {initial.author_name}'s {isRecognition ? 'recognition' : 'story'}.</p>
      )}
      {isRecognition && mode === 'new' && (
        <TellMiles ctx={ctx} toast={toast} onDraft={(d) => setF((x) => ({ ...x, recipientId: d.recipientId || x.recipientId, title: d.title || x.title, body: d.body || x.body, behaviorId: d.behaviorId || x.behaviorId }))} />
      )}
      {isRecognition && (
        <>
          <label className="fl">Who are you recognizing?</label>
          <PersonPicker ctx={ctx} people={candidates} value={f.recipientId} onChange={(v) => setF({ ...f, recipientId: v })}
            label="Who are you recognizing" placeholder={typedOnly ? `${initial.recipient} (as typed)` : 'Find a person…'} note={(p) => teamName(p.team_id)} />
          {f.recipientId && (
            <div className="who2 pickedwho">
              <Avatar person={candidates.find((p) => p.user_id === f.recipientId)} size={28} />
              <span className="meta">A gold star goes on their Awards page{mode === 'new' ? '' : ' once it is published'}.</span>
            </div>
          )}
          <label className="fl">Title, a short line for the gold star</label>
          <input type="text" maxLength={90} placeholder="Held the Thursday deadline when the server went down"
            value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </>
      )}
      {ties.length > 1 && (
        <>
          <label className="fl">What is it about?</label>
          <div className="tagrow" role="radiogroup" aria-label="What is it about">
            {ties.map(([k, label]) => (
              <button key={k || 'behavior'} type="button" className="pill" role="radio" aria-checked={tie === k} aria-pressed={tie === k}
                onClick={() => setF({ ...f, tie: k })}>{label}</button>
            ))}
          </div>
        </>
      )}
      {!tie && (
        <>
          <label className="fl">Which {term.one}?</label>
          <div className="tagrow" role="radiogroup" aria-label={`Which ${term.one}`}>
            {behaviors.map((b) => (
              <button key={b.id} type="button" className="pill" role="radio" aria-checked={f.behaviorId === b.id} aria-pressed={f.behaviorId === b.id}
                onClick={() => setF({ ...f, behaviorId: b.id })}>
                <N n={b.number} /> {b.title}{b.is_example ? ` (${tagWord(ctx.org).toLowerCase()})` : ''}
              </button>
            ))}
          </div>
        </>
      )}
      {(tie === 'purpose' || tie === 'vision') && (
        <p className="quiet">{(tie === 'purpose' ? org.mission : org.vision) || `No ${tie} written yet. An admin adds it in Admin, About us.`}</p>
      )}
      {tie === 'value' && (
        <>
          <label className="fl">Which value?</label>
          <div className="tagrow" role="radiogroup" aria-label="Which value">
            {values.map((v) => (
              <button key={v.id} type="button" className="pill" role="radio" aria-checked={f.valueId === v.id} aria-pressed={f.valueId === v.id}
                onClick={() => setF({ ...f, valueId: v.id })}>{v.name}</button>
            ))}
          </div>
        </>
      )}
      {tie === 'theme' && (
        <>
          <label className="fl">Which theme?</label>
          <div className="tagrow" role="radiogroup" aria-label="Which theme">
            {themes.map((t) => (
              <button key={t.id} type="button" className="pill" role="radio" aria-checked={f.themeId === t.id} aria-pressed={f.themeId === t.id}
                onClick={() => setF({ ...f, themeId: t.id })}>{t.title}</button>
            ))}
          </div>
        </>
      )}
      <label className="fl">{isRecognition ? 'What did they do, and what did it change?' : 'What happened, and who did it?'}</label>
      <RichTextArea id={isRecognition ? 'recBody' : 'storyBody'} rows={5} value={f.body}
        onChange={(body) => setF({ ...f, body })} />
      <FileEditor id={isRecognition ? 'recFiles' : 'storyFiles'} existing={existing} removeIds={removeIds}
        setRemoveIds={setRemoveIds} files={f.files} setFiles={(files) => setF({ ...f, files })} />
      {mode !== 'published' && (
        <CheckOption on={f.notify} set={(v) => setF({ ...f, notify: v })}>
          Email it to my team{mode === 'new' ? '' : ' when it is published'}. After it is posted you can
          check who it goes to, add a note, and send it.
        </CheckOption>
      )}
      {mode === 'new' && <p className="meta" style={{ marginTop: 10 }}>Save as draft to finish it later. Only you see a draft.</p>}
    </Modal>
  );
}

/**
 * Asks for the team email after a story or recognition is published (R7.2).
 * Anything can call it; ShareHost in App.jsx, mounted once, shows the pop-up.
 */
export function offerTeamShare(kind, record) {
  window.dispatchEvent(new CustomEvent('cp-share', { detail: { kind, record } }));
}

/**
 * Emails a story or a recognition (R7.2). The addresses start as the
 * author's own team, without the author; any team, or everyone, can be added,
 * and any address added or removed. Nothing goes until Send is pressed. People
 * who opted out of portal email are never listed, and the server skips them too.
 */
export function ShareDialog({ ctx, kind, record, onClose, toast }) {
  const { org, teams, behaviors, term } = ctx;
  const isStory = kind === 'story';
  const noun = isStory ? 'Story' : 'Recognition';
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const behavior = behaviors.find((b) => b.id === record.behavior_id) ?? record.behaviors ?? null;

  useEffect(() => {
    listTeamEmails(org.id).then((list) => {
      setPeople(list);
      const mine = list.find((m) => m.userId === record.author_id)?.teamId;
      if (mine) setTo(list.filter((m) => m.teamIds.includes(mine) && m.userId !== record.author_id).map((m) => m.email).join(', '));
    }).catch(() => setPeople([]));
  }, [org.id, record.id]);

  const authorTeam = people?.find((m) => m.userId === record.author_id)?.teamId ?? null;

  async function send() {
    const recipients = splitAddresses(to);
    if (!recipients.length) return toast('Add at least one email address.');
    setBusy(true);
    try {
      const res = isStory
        ? await shareStoryByEmail(record.id, recipients, note.trim() || null)
        : await shareRecognitionByEmail(record.id, recipients, note.trim() || null);
      toast(`${noun} sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}.`);
      onClose();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Email this ${noun.toLowerCase()}`} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={send} disabled={busy}>{busy ? 'Sending…' : `Send ${noun}`}</button>
      </>}>
      {!isStory && (
        <p className="rectitle">{record.recipient_user_id && <GoldStar size={16} />} {record.title || record.recipient}</p>
      )}
      {behavior && <div className="tagrow"><BehaviorTag behavior={behavior} /></div>}
      {!behavior && isStory && record.tie && <div className="tagrow"><StoryTag ctx={ctx} story={record} /></div>}
      <Rich className="quiet" text={record.body} />

      <Recipients ctx={ctx} people={people} value={to} onChange={setTo} exclude={record.author_id}
        hint={people === null ? 'Finding your team…'
          : authorTeam ? `Started with ${teams.find((t) => t.id === authorTeam)?.name ?? 'the author'}'s team. Add or remove anyone.`
            : 'The author is not on a team yet. Add a person, a team, everyone, or type addresses.'} />

      <label className="fl" htmlFor="shareNote">Add a note, optional</label>
      <RichTextArea id="shareNote" rows={3} value={note} onChange={setNote} />
      <p className="meta" style={{ marginTop: 12 }}>
        The email carries the {term.one}, {isStory ? 'the story' : 'who was recognized and why'}, pictures and
        links to any other files, and a button to open it in the portal.
      </p>
    </Modal>
  );
}

/**
 * Emails a recognition or an award, formatted, with its files. Unlike a
 * story, the address line starts empty: this usually goes to one person.
 */
export function ShareRecord({ ctx, kind, id, summary, onClose, toast }) {
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState(null);
  const noun = kind === 'award' ? 'award' : 'recognition';
  useEffect(() => { if (ctx?.org?.id) listTeamEmails(ctx.org.id).then(setPeople).catch(() => setPeople([])); }, [ctx?.org?.id]);

  async function send() {
    const recipients = splitAddresses(to);
    if (!recipients.length) return toast('Add at least one email address.');
    setBusy(true);
    try {
      const res = kind === 'award'
        ? await shareAwardByEmail(id, recipients, note.trim() || null)
        : await shareRecognitionByEmail(id, recipients, note.trim() || null);
      toast(res?.mode === 'mailto'
        ? 'Your email program opened with it written out.'
        : `Sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}.`);
      onClose();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Email this ${noun}`} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={send} disabled={busy}>{busy ? 'Sending…' : `Send ${noun}`}</button>
      </>}>
      {summary}
      <Recipients ctx={ctx} people={people} value={to} onChange={setTo} />
      <label className="fl" htmlFor="shareNote">Add a note, optional</label>
      <RichTextArea id="shareNote" rows={3} value={note} onChange={setNote} />
      <p className="meta" style={{ marginTop: 12 }}>
        The email carries everything on the record: who, what, the {noun === 'award' ? 'Values and citation' : 'title and what happened'},
        with pictures shown in the email and links to any other files.
      </p>
    </Modal>
  );
}


/**
 * Send, from any record (R11.30): the same dialog as "Email it" on Recognize, with "Copy link" in it. A story or a
 * recognition gets exactly that dialog. A draft or anything only some people can see can only be linked.
 */
export function SendDialog({ ctx, kind, id, title = '', onClose, toast }) {
  const [found, setFound] = useState(undefined);
  const [people, setPeople] = useState(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const row = kind === 'story' ? ctx.activity?.stories?.find((x) => x.id === id) : kind === 'recognition' ? ctx.activity?.recognitions?.find((x) => x.id === id) : null;
  const asBefore = row && !row.is_draft && !row.slim;
  const copy = () => sendLink(recordLink(kind, id), title, toast);

  useEffect(() => {
    if (asBefore) return;
    readRecordForShare(kind, id).then((x) => {
      setFound(x);
      if (!x || x.blocked) return;
      listTeamEmails(ctx.org.id).then((list) => {
        setPeople(list);
        // An item of a team starts with that team; everything else starts empty.
        if (x.teamId) setTo(list.filter((m) => !m.off && m.teamIds?.includes(x.teamId)).map((m) => m.email).join(', '));
      }).catch(() => setPeople([]));
    }).catch(() => setFound(null));
  }, [kind, id]);

  if (asBefore) return <ShareDialog ctx={ctx} kind={kind} record={row} onClose={onClose} toast={toast} />;

  async function send() {
    const recipients = splitAddresses(to);
    if (!recipients.length) return toast('Add at least one email address.');
    setBusy(true);
    try {
      const res = await shareRecordByEmail(kind, id, recipients, note.trim() || null);
      toast(`Sent to ${res.sent} ${res.sent === 1 ? 'person' : 'people'}.`);
      onClose();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  const can = found && !found.blocked;
  return (
    <Modal title={found ? `Send this ${found.label.toLowerCase()}` : 'Send'} onClose={onClose} wide={can}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn ghost" onClick={copy}>Copy link</button>
        {can && <button className="btn" onClick={send} disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>}
      </>}>
      {found === undefined && <p className="meta">Opening…</p>}
      {found === null && <p className="meta">Copy the link to send it.</p>}
      {found?.blocked && <p>Only some people can see this, or it is still a draft, so it isn’t emailed. Copy the link: it opens for whoever may see it.</p>}
      {can && (
        <>
          <p className="rectitle">{found.title}</p>
          {found.facts.length > 0 && <p className="meta">{found.facts.map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>}
          {found.text && <Rich className="quiet" text={found.text} />}
          <Recipients ctx={ctx} people={people} value={to} onChange={setTo} />
          <label className="fl" htmlFor="shareNote">Add a note, optional</label>
          <RichTextArea id="shareNote" rows={3} value={note} onChange={setNote} />
        </>
      )}
    </Modal>
  );
}

/* -------------------------------------------------------------- what's good */

const KIND_LABEL = { recognition: 'Recognition', story: 'Story', award: 'Award' };

/**
 * Every recognition, story and award that has been recorded, newest
 * first, in one list: the Connection counterpart of Cadence, Sessions. Same
 * value and behavior filters, team toggle, search and "See more".
 */
function WhatsGood({ ctx }) {
  const { activity, grants, behaviors, values, teams, people, openRecord, openBehavior, term } = ctx;
  const [shows, setShows] = useState({ recognition: true, story: true, award: true, archived: false });
  const show = (k) => (v) => setShows((s) => ({ ...s, [k]: v }));
  const [value, setValue] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [behavior, setBehavior] = useState(ALL);
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const toast = useToast();
  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));
  const valueName = Object.fromEntries(values.map((v) => [v.id, v.name]));
  const teamName = (id) => teams.find((t) => t.id === id)?.name;

  const all = [
    ...activity.recognitions.map((r) => ({
      kind: 'recognition', row: r, id: r.id, at: r.created_at, by: r.author_name, byId: r.author_id,
      to: r.recipient, toId: r.recipient_user_id, title: r.title, text: r.body, behavior: byId[r.behavior_id]
    })),
    ...activity.stories.map((st) => ({
      kind: 'story', row: st, id: st.id, at: st.created_at, by: st.author_name, byId: st.author_id,
      text: st.body, behavior: byId[st.behavior_id],
      // A story about a value carries it as an award does, for the tag and the Value filter.
      ...(st.tie === 'value' && valueName[st.value_id] ? { valueNames: [valueName[st.value_id]] } : {}),
      about: st.tie && st.tie !== 'value' ? st : null
    })),
    ...(grants ?? []).map((g) => ({
      kind: 'award', row: g, id: g.id, at: g.granted_at, by: g.granted_by_name, byId: g.granted_by,
      to: g.team_id ? `${g.recipient_name} team` : g.recipient_name, toId: g.recipient_user_id, team: g.team_id,
      title: g.award?.name, text: g.citation, valueNames: (g.award?.valueIds ?? []).map((id) => valueName[id]).filter(Boolean),
      valueCats: categoriesOfValues(behaviors, g.award?.valueIds)
    }))
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const rows = all.filter((x) => {
    if (!shows[x.kind]) return false;
    if (x.row?.archived && !shows.archived) return false;
    if (behavior !== ALL && x.behavior?.id !== behavior) return false;
    // A behavior's own category; an award has no behavior, so its Values' categories.
    if (category !== ALL && !(x.behavior ? inCategory(x.behavior, category) : (x.valueCats ?? []).includes(category))) return false;
    if (value !== ALL) {
      const names = x.behavior ? x.behavior.values.map((v) => v.name) : (x.valueNames ?? []);
      if (!names.includes(value)) return false;
    }
    return true;
  });

  const was = (id, name, teamId, at) => onTeamAt(findPerson(people, { id, name }), teamId, at);
  const tools = useListTools({
    ctx, rows,
    onTeam: (x, teamId) => x.team === teamId || was(x.byId, x.by, teamId, x.at) || (!!x.to && was(x.toId, x.to, teamId, x.at)),
    text: (x) => searchable(ctx, [KIND_LABEL[x.kind], x.by, x.to, x.title, x.text, x.valueNames, x.about ? aboutWords(ctx, x.about) : '',
      fmtDay(x.at), behaviorWords(x.behavior)])
  });

  return (
    <section>
      <div className="sectionhead">
        <h2>Seen in Action</h2>
        <span className="note">Every recognition, story, and award that has been recorded</span>
      </div>
      <ListBar q={tools.q} setQ={tools.setQ} placeholder={`Search a person, a ${term.one}, a word from the story`} rows
        picks={behaviorPicks(ctx, { value, setValue, category, setCategory, behavior, setBehavior }, tools)}
        shows={[
          { label: 'Recognition', on: shows.recognition, set: show('recognition'), def: true },
          { label: 'Stories', on: shows.story, set: show('story'), def: true },
          { label: 'Awards', on: shows.award, set: show('award'), def: true },
          { label: 'Archived', on: shows.archived, set: show('archived') }
        ]}
        shown={tools.total} total={all.filter((x) => shows.archived || !x.row?.archived).length} />

      <div className="rowlist">
        {tools.shown.map((x) => {
          const p = preview(x.text ?? '');
          return (
            <div key={`${x.kind}-${x.id}`} className="row recrow" {...clickOpen(() => (x.kind === 'award' ? setOpen(x) : openRecord(x.kind, x.id)))}>
              <div>
                <div className="s who2">
                  <Avatar person={findPerson(people, { id: x.byId, name: x.by })} name={x.by} size={18} />
                  {x.by}{x.to ? <> &rarr; {x.to}</> : null} &nbsp;/&nbsp; {fmtDay(x.at)}
                  {x.behavior && <BehaviorTag behavior={x.behavior} onClick={() => openBehavior(x.behavior.id)} />}
                  {x.about && <StoryTag ctx={ctx} story={x.about} />}
                  {(x.valueNames ?? []).map((n) => <Tag key={n} type="value">{n}</Tag>)}
                </div>
                <div className="t">
                  {x.kind === 'award' ? (x.title ?? 'Award') : x.kind === 'recognition' ? (x.title || 'Recognition') : 'Story'}
                  <Tag type={x.kind === 'award' ? 'value' : x.kind === 'recognition' ? 'live' : 'plain'}>{KIND_LABEL[x.kind]}</Tag>
                  {x.kind === 'recognition' && x.toId && <GoldStar size={14} />}
                  {x.kind === 'award' && <Crest height={16} pips={Math.max(1, (x.valueNames ?? []).length)} />}
                  {x.team && teamName(x.team) && <Tag type="plain">{teamName(x.team)}</Tag>}
                </div>
                {p.text && <div className="recbody"><p className="quiet">{p.text}</p></div>}
                <div className="recmore">
                  {(x.row.attachments ?? x.row.story_attachments ?? x.row.recognition_attachments ?? []).length > 0 && (
                    <Attachments files={x.row.attachments ?? x.row.story_attachments ?? x.row.recognition_attachments} compact />
                  )}
                  <div className="fcardsocial hasquick"><ListSocial ctx={ctx} kind={x.kind} id={x.id} title={x.title ?? ''} extra={{ behaviorId: x.row?.behavior_id, body: x.row?.body }} /></div>
                  <div className="btnrow"><button className="btn small" onClick={() => (x.kind === 'award' ? setOpen(x) : openRecord(x.kind, x.id))}>Open</button></div>
                </div>
              </div>
            </div>
          );
        })}
        {!tools.shown.length && (all.length
          ? <Empty match onClear={() => { setValue(ALL); setCategory(ALL); setBehavior(ALL); setShows({ recognition: true, story: true, award: true, archived: false }); tools.setQ(''); }} />
          : <Empty>Nothing recognized yet. Add a story or recognition on its own tab; both show here, with awards.</Empty>)}
      </div>
      <MoreButton tools={tools} />
      {editing && (
        <RecordEditor ctx={ctx} kind={editing.kind} row={editing.row} toast={toast}
          onClose={() => setEditing(null)} onDone={() => setEditing(null)} />
      )}
      {open && <AwardDetail ctx={ctx} award={open} onEdit={(row) => { setOpen(null); setEditing({ kind: 'award', row }); }} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** An award in full: its Values, who gave it to whom and when, the citation and files. */
function AwardDetail({ ctx, award, onEdit, onClose }) {
  const toast = useToast();
  return (
    <Modal title={award.title ?? 'Award'} onClose={onClose}
      footer={<>
        <RecordActions ctx={ctx} kind="award" row={award.row} toast={toast} onEdit={onEdit} onChanged={onClose} onDeleted={onClose} />
        <button className="btn ghost" onClick={onClose}>Close</button>
      </>}>
      <p className="rectitle"><Crest height={20} pips={Math.max(1, (award.valueNames ?? []).length)} /> {award.title ?? 'Award'}</p>
      <div className="tagrow">{(award.valueNames ?? []).map((n) => <Tag key={n} type="value">{n}</Tag>)}</div>
      <p className="meta">Conferred on {award.to} by {award.by}, {fmtDay(award.at)}</p>
      <p className="confirmbody" style={{ whiteSpace: 'pre-wrap' }}>{award.text}</p>
      {(award.row.attachments ?? []).length > 0 && <Attachments files={award.row.attachments} />}
    </Modal>
  );
}
