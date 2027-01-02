import React, { useEffect, useState, useCallback, useRef, Suspense, lazy } from 'react';
import { ownColor, textOn, portalColors } from '../supabase/functions/_shared/button.js';
import { installLongPress } from './lib/longPress.js';
import Jump from './components/Jump.jsx';
import { openThread, roundAbout, setSocialOrg } from './lib/socialKinds.js';
import { Icon } from './components/icons.jsx';
import { useDismissed } from './lib/dismiss.js';
import { offFeatures, isViewOnly, hasExecuteWork, hasPracticeWork, readOnly, oneScreen } from './lib/off.js';
const OffIntro = lazy(() => import('./views/Off.jsx').then((m) => ({ default: m.OffIntro })));
const ViewOnlyBar = lazy(() => import('./views/Off.jsx').then((m) => ({ default: m.ViewOnlyBar })));
import { getOffState } from './lib/api.js';
const OffPage = lazy(() => import('./views/Off.jsx'));
const OffModal = lazy(() => import('./views/Off.jsx').then((m) => ({ default: m.OffModal })));

// Screens most people open rarely, or only editors open, load when first
// needed, which keeps the first page light.
import { isChunkError, mayRecover, recover, UPDATING } from './lib/reload.js';
import { startAddress } from './lib/startLink.js';
import { planChoice } from '../supabase/functions/_shared/planChoice.js';
const Admin = lazy(() => import('./views/Admin.jsx'));
const TrophyWall = lazy(() => import('./views/TrophyWall.jsx'));
const Conviction = lazy(() => import('./views/Conviction.jsx'));
const Execute = lazy(() => import('./views/Execute.jsx'));
const NoOrg = lazy(() => import('./views/NoOrg.jsx'));
const JoinInvite = lazy(() => import('./views/JoinInvite.jsx'));
// (Execute, the trophy wall and Commitments are also fetched when idle; see SCREENS.)
const MyCommitments = lazy(() => import('./views/Commitments.jsx'));
import {
  getSession, onAuthChange, signOut, orgInviteInfo,
  listMyOrganizations, listValues, listSystemCategories,
  listBehaviors, listRituals, listCategories,
  listPeople, listTeams, listTeamMembers, listMyNoticeReads, listTeamUnread, listAwardTypes, listAwardGrants,
  listIterations, getActivityHistory, shapeHistory, listRecognitions, listStories, listMyFluencyMarks, listAdoptedProposals, listRecordCounts, shapeLibrary,
  getPulseStatus, getPulseSpreadByRound, listItems, listStrategy, listMeasures, listRitualFilters, listRhythms, trialState,
  ARRIVED_FROM_RESET, onPasswordRecovery
} from './lib/api.js';
import ProfileDialog, { ChangePasswordDialog } from './views/Profile.jsx';
import { Avatar, ConfirmHost, confirmAction, OrgMark, Modal, useToast, TagActionsHost, showToast, Switch, CheckOption, Reminder, Loading, OneScreen, NoRun } from './components/ui.jsx';
import { PREF_TOPICS, word } from '../supabase/functions/_shared/weekly.js';
import { foldsBelongTo } from './components/Section.jsx';
// The drafts dialog pulls in every record form; it loads when opened.
const DraftsDialog = lazy(() => import('./views/RecordEditor.jsx').then((m) => ({ default: m.DraftsDialog })));
import { NavIcon } from './components/badges.jsx';
import { termFor } from './lib/term.js';
import { billingNotices, accessState } from './lib/billing.js';
import { billingToday, getMyEmailPrefs, myCalendar, resetCalendarLinks, setMyWeekly, recordExists, setDigestEmails, setEmailOptOut, setMeetingEmails, setBriefEmails, setAsyncEmails, setEmailReplies, setReminders, undoEmailChange, setRsvp, closeAsync } from './lib/api.js';
import Home from './views/Home.jsx';
import { unreadNotices, unreadTeamPosts, newTeamRows, liveForMe } from './lib/teams.js';
// My teams and a live session pull in Practice's screens; they load when opened.
const YourTeams = lazy(() => import('./views/YourTeams.jsx'));
const LiveSession = lazy(() => import('./views/LiveSession.jsx'));
import { subscribeOrgLive } from './lib/api.js';
import PulseCheck from './views/PulseCheck.jsx';
import { MilesButton } from './components/MilesButton.jsx';
import { labelsFor, owedCount, keepsKind } from './lib/itemCore.js';
import { fmtDayTime } from './lib/dates.js';
import { InboxButton, InboxPage } from './components/Inbox.jsx';
import { NextStepHost, thankSeed } from './components/NextStep.jsx';

// Every other screen loads on first visit; prefetchScreens fetches them ahead.
const SCREENS = {
  clarity: () => import('./views/Clarity.jsx'),
  behavior: () => import('./views/Behavior.jsx'),
  cadence: () => import('./views/Cadence.jsx'),
  connection: () => import('./views/Connection.jsx'),
  details: () => import('./views/Details.jsx'),
  miles: () => import('./components/Miles.jsx'),
  execute: () => import('./views/Execute.jsx'),
  wall: () => import('./views/TrophyWall.jsx'),
  commitments: () => import('./views/Commitments.jsx')
};
const Clarity = lazy(SCREENS.clarity);
const Behavior = lazy(SCREENS.behavior);
const Cadence = lazy(SCREENS.cadence);
const Connection = lazy(SCREENS.connection);
const MilesPanel = lazy(SCREENS.miles);
const detailPage = (name) => lazy(() => SCREENS.details().then((m) => ({ default: m[name] })));
const StoryPage = detailPage('StoryPage');
const RecognitionPage = detailPage('RecognitionPage');
const IterationPage = detailPage('IterationPage');
const AwardPage = detailPage('AwardPage');
const TiedPage = detailPage('TiedPage');
const ValuePage = lazy(() => import('./views/Value.jsx').then((m) => ({ default: m.ValuePage })));
const RitualPage = detailPage('RitualPage');
const PlacementPage = detailPage('PlacementPage');
const RhythmRecord = lazy(() => import('./views/Rhythms.jsx').then((m) => ({ default: m.RhythmRecord })));
const SystemPage = lazy(() => SCREENS.cadence().then((m) => ({ default: m.SystemPage })));
const SendDialog = lazy(() => SCREENS.connection().then((m) => ({ default: m.SendDialog })));
const ShareDialog = lazy(() => SCREENS.connection().then((m) => ({ default: m.ShareDialog })));
const PostForm = lazy(() => import('./views/Connection.jsx').then((m) => ({ default: m.PostForm })));
const DecideWriteDialog = lazy(() => import('./components/DecideAsync.jsx').then((m) => ({ default: m.DecideDialog })));
const IssueCloseDialog = lazy(() => import('./components/items.jsx').then((m) => ({ default: m.IssueCloseDialog })));
const DoneDialogLazy = lazy(() => import('./components/items.jsx').then((m) => ({ default: m.DoneDialog })));
const ItemDialogLazy = lazy(() => import('./components/items.jsx').then((m) => ({ default: m.ItemDialog })));
const AsyncShareDialog = lazy(() => import('./views/LiveSession.jsx').then((m) => ({ default: m.AsyncShareDialog })));
const ImportBehaviors = lazy(() => import('./components/ImportBehaviors.jsx'));
const WeeklyIssuePage = lazy(() => import('./views/Weekly.jsx').then((m) => ({ default: m.WeeklyIssuePage })));
const WeeklyDeskPage = lazy(() => import('./views/Weekly.jsx').then((m) => ({ default: m.WeeklyDeskPage })));
const RecommendationsPage = lazy(() => import('./views/Recommendations.jsx'));
const AsyncStart = lazy(() => import('./components/startSession.jsx').then((m) => ({ default: m.AsyncStart })));
const ReviewScreen = lazy(() => import('./components/CultureReview.jsx'));
const PracticeScreen = lazy(() => import('./components/PracticeScreen.jsx'));
const SignIn = lazy(() => import('./views/SignIn.jsx'));
const SetNewPassword = lazy(() => import('./views/SignIn.jsx').then((m) => ({ default: m.SetNewPassword })));
const EmailLink = lazy(() => import('./views/SignIn.jsx').then((m) => ({ default: m.EmailLink })));
// A link we emailed to confirm a new account: ?verify=<token>. It stands on its own, whoever is signed in.
const VERIFY = (() => { try { return new URLSearchParams(window.location.search).get('verify'); } catch { return null; } })();
/**
 * Once Home has its data and has drawn, fetches the other screens one at a time,
 * most used first, so moving between them stays instant without competing with
 * the first screen. Returns how to stop it.
 */
function prefetchScreens({ execute }) {
  if (navigator.connection?.saveData) return undefined;
  const list = ['cadence', 'behavior', 'details', 'connection', ...(execute ? ['execute'] : []), 'clarity', 'commitments', 'wall', 'miles'];
  let stopped = false;
  const idle = (go) => ('requestIdleCallback' in window ? window.requestIdleCallback(go, { timeout: 4000 }) : setTimeout(go, 200));
  const next = () => {
    const name = list.shift();
    if (name && !stopped) idle(() => { if (!stopped) SCREENS[name]().catch(() => {}).then(next); });
  };
  const wait = setTimeout(next, 2000);
  return () => { stopped = true; clearTimeout(wait); };
}

/** Opens the share dialog when a story, a recognition or an async run asks for it; the dialog loads then. */
function ShareHost({ ctx }) {
  const [open, setOpen] = useState(null);
  // A question about an item (done? close it?) asks over whatever is open, so the item is still there after.
  const [ask, setAsk] = useState(null);
  const toast = useToast();
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  useEffect(() => {
    const on = (e) => setOpen(e.detail);
    const close = (e) => setAsk({ ...e.detail, kind: 'issue-close' });
    const item = (e) => setOpen({ ...e.detail, kind: 'item' });
    const write = (e) => setOpen({ ...e.detail, kind: 'decide-write' });
    window.addEventListener('cp-decide-write', write);
    // Open any record at an Activity action (R10.9): items as their page, themes and measures as theirs.
    const openAt = (e) => {
      const { kind, id, action } = e.detail ?? {};
      if (!kind || !id) return;
      if (action) window.__cpPending = { kind, id, action };
      if (kind === 'item') window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } }));
      else ctxRef.current.openRecord(kind, id);
      if (action) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-thread', { detail: { kind, id, action } })), 500);
    };
    window.addEventListener('cp-open', openAt);
    const recognize = (e) => setOpen({ ...e.detail, kind: 'recognize' });
    window.addEventListener('cp-recognize', recognize);
    window.addEventListener('cp-share', on);
    window.addEventListener('cp-issue-close', close);
    window.addEventListener('cp-item', item);
    // The top nav and the rail go to a page: an item open over the page closes.
    const nav = () => setOpen((o) => (o?.kind === 'item' ? null : o));
    window.addEventListener('cp-nav', nav);
    const done = (e) => setAsk({ ...e.detail, kind: 'done' });
    window.addEventListener('cp-done', done);
    // Practice it: the ritual that practices the behavior of the week, run the way you pick, credited to this behavior.
    const practice = async (e) => {
      const c = ctxRef.current;
      const all = (c.rituals ?? []).filter((r) => !r.archived);
      const b = (c.behaviors ?? []).find((x) => x.id === e.detail.behaviorId);
      const ritual = all.find((r) => r.applies_to_all && /week/i.test(r.name)) ?? all.find((r) => r.applies_to_all) ?? all.find((r) => (b?.rituals ?? []).some((y) => y.id === r.id));
      if (!ritual) { toast('No ritual practices this yet. Add one on Practice, Systems.'); return; }
      const behaviorIds = [e.detail.behaviorId];
      if (e.detail.way !== 'here' && c.oneScreen()) { c.openOff('live'); return; }
      if (e.detail.way === 'async') { setOpen({ kind: 'async-start', ritual, behaviorIds }); return; }
      try { const m = await import('./components/startSession.jsx'); await m.goLive(c, { ritual, here: e.detail.way !== 'live', behaviorIds }); } catch (err) { toast(err.message); }
    };
    window.addEventListener('cp-practice', practice);
    // Run a ritual, system or rhythm from its play icon, the way you pick; a rhythm's run counts for its next date.
    const run = async (e) => {
      const c = ctxRef.current;
      const { kind, id, way } = e.detail;
      const rhythm = kind === 'rhythm' ? (c.rhythms ?? []).find((r) => r.id === id) : null;
      const { nextOccurrence } = await import('./lib/rhythm.js');
      const what = { ritual: kind === 'ritual' ? (c.allRituals ?? c.rituals).find((r) => r.id === id) : null, rhythm,
        system: kind === 'ritual' ? null : (c.allSystems ?? c.systems).find((s) => s.id === (rhythm?.system_category_id ?? id)),
        date: rhythm ? nextOccurrence(rhythm, undefined, c.activity?.iterations ?? []) ?? null : null };
      if (!what.ritual && !what.system) return;
      if (way !== 'here' && c.oneScreen(what.system)) { c.openOff('live'); return; }
      if (way === 'async') { setOpen({ kind: 'async-start', ...what }); return; }
      try { const m = await import('./components/startSession.jsx'); await m.goLive(c, { ...what, here: way !== 'live' }); } catch (err) { toast(err.message); }
    };
    window.addEventListener('cp-run', run);
    const source = (e) => setOpen({ kind: 'source', build: !!e.detail?.build });
    window.addEventListener('cp-source', source);
    const review = (e) => setOpen({ kind: 'review', mode: e.detail.mode, id: e.detail.id });
    window.addEventListener('cp-review', review);
    const howto = (e) => setOpen({ kind: 'howto', id: e.detail.id });
    window.addEventListener('cp-howto', howto);
    const post = (e) => setOpen({ ...e.detail, kind: 'post', postKind: e.detail.kind });
    const newItem = (e) => setOpen({ ...e.detail, kind: 'new-item' });
    const send = (e) => setOpen({ kind: 'send', record: e.detail });
    window.addEventListener('cp-send', send);
    window.addEventListener('cp-post', post);
    window.addEventListener('cp-new-item', newItem);
    return () => { window.removeEventListener('cp-post', post); window.removeEventListener('cp-new-item', newItem); window.removeEventListener('cp-decide-write', write); window.removeEventListener('cp-share', on); window.removeEventListener('cp-issue-close', close); window.removeEventListener('cp-item', item); window.removeEventListener('cp-nav', nav); window.removeEventListener('cp-done', done); window.removeEventListener('cp-practice', practice); window.removeEventListener('cp-run', run); window.removeEventListener('cp-source', source); window.removeEventListener('cp-review', review); window.removeEventListener('cp-howto', howto); window.removeEventListener('cp-recognize', recognize); window.removeEventListener('cp-send', send); };
  }, []);
  const answer = (ok) => { setAsk(null); ask.resolve?.(ok); };
  return (
    <>
      {open && <OpenDialog ctx={ctx} open={open} setOpen={setOpen} toast={toast} />}
      {ask && <Suspense fallback={null}>{ask.kind === 'done'
        ? <DoneDialogLazy ctx={ctx} item={ask.item} onDone={answer} />
        : <IssueCloseDialog ctx={ctx} item={ask.item} state={ask.state} onDone={answer} />}</Suspense>}
    </>
  );
}

/** The one dialog or item page ShareHost has open. */
function OpenDialog({ ctx, open, setOpen, toast }) {
  if (open.kind === 'item') {
    const it = (ctx.items ?? []).find((x) => x.id === open.id);
    if (!it) { setTimeout(() => { setOpen(null); toast("That item isn't there any more, or isn't one you can see."); }, 0); return null; }
    return <Suspense fallback={null}><ItemDialogLazy ctx={ctx} item={it} strategy={ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] }} items={ctx.items ?? []}
      onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems?.()} /></Suspense>;
  }
  if (open.kind === 'new-item') {
    return <Suspense fallback={null}><ItemDialogLazy ctx={ctx} item={null} seed={open.seed} strategy={ctx.strategy ?? { themes: [], initiatives: [], outcomes: [] }} items={ctx.items ?? []}
      onClose={() => setOpen(null)} onSaved={() => ctx.refreshItems?.()} /></Suspense>;
  }
  if (open.kind === 'post') return <Suspense fallback={null}><PostForm ctx={ctx} kind={open.postKind} seed={open.seed} toast={toast} onClose={() => setOpen(null)} onDone={() => { setOpen(null); ctx.reload?.(); ctx.refreshCounts?.(); }} /></Suspense>;
  // A recognition Miles suggested from a transcript: the form, filled in, for you to finish and post.
  if (open.kind === 'recognize') return <Suspense fallback={null}><PostForm ctx={ctx} kind="recognition" seed={open.seed} toast={toast} onClose={() => setOpen(null)} onDone={() => { setOpen(null); ctx.reload?.(); }} /></Suspense>;
  if (open.kind === 'decide-write') {
    const it = (ctx.activity?.iterations ?? []).find((x) => x.id === open.runId);
    const item = (ctx.items ?? []).find((x) => x.id === open.itemId);
    if (!it || !item) { setTimeout(() => setOpen(null), 0); return null; }
    return <Suspense fallback={null}><DecideWriteDialog ctx={ctx} it={it} item={item} onDone={() => setOpen(null)} /></Suspense>;
  }
  if (open.kind === 'source') return <Suspense fallback={null}><ImportBehaviors ctx={ctx} build={open.build} onClose={() => setOpen(null)} /></Suspense>;
  // A record page behind these reads its output again.
  const closeScreen = () => { setOpen(null); window.dispatchEvent(new CustomEvent('cp-screen-closed')); };
  if (open.kind === 'howto') return <Suspense fallback={null}><PracticeScreen ctx={ctx} at={open.id} onClose={closeScreen} /></Suspense>;
  if (open.kind === 'review') return <Suspense fallback={null}><ReviewScreen ctx={ctx} mode={open.mode} id={open.id} onClose={closeScreen} /></Suspense>;
  if (open.kind === 'async-start') return <Suspense fallback={null}><AsyncStart ctx={ctx} system={open.system ?? null} ritual={open.ritual} rhythm={open.rhythm ?? null} date={open.date ?? null} behaviorIds={open.behaviorIds ?? null} onClose={() => setOpen(null)} /></Suspense>;
  if (open.kind === 'async') return <Suspense fallback={null}><AsyncShareDialog ctx={ctx} it={open.record} onClose={() => setOpen(null)} /></Suspense>;
  if (open.kind === 'send') return <Suspense fallback={null}><SendDialog ctx={ctx} {...open.record} toast={toast} onClose={() => setOpen(null)} /></Suspense>;
  return <Suspense fallback={null}><ShareDialog ctx={ctx} kind={open.kind} record={open.record} toast={toast} onClose={() => setOpen(null)} /></Suspense>;
}

/** Puts an organization's button colors on the page, and returns how to take them off. */
function wearColor(accent) {
  const c = portalColors(accent);
  if (!c) return undefined;
  const root = document.documentElement;
  const names = [];
  for (const [theme, set] of [['', c.light], ['d-', c.dark]]) {
    for (const [k, v] of Object.entries(set)) { const name = `--own-${theme}${k}`; root.style.setProperty(name, v); names.push(name); }
  }
  root.classList.add('owncolor');
  return () => { root.classList.remove('owncolor'); names.forEach((n) => root.style.removeProperty(n)); };
}

const ALL_ROLES = ['member', 'leader', 'admin', 'champion', 'owner'];
const EDITORS = ['admin', 'champion', 'owner'];

// The working sections: the rail on a wide screen, a bar along the bottom
// on a phone. `short` is the phone label.
const NAV = [
  { id: 'home', label: 'Home', short: 'Home', sub: 'About us', roles: ALL_ROLES },
  { id: 'clarity', label: 'Name', short: 'Name', sub: (t) => `The ${t.many}`, roles: ALL_ROLES },
  { id: 'connection', label: 'Recognize', short: 'Recognize', sub: 'Recognition, stories', roles: ALL_ROLES },
  { id: 'cadence', label: 'Practice', short: 'Practice', sub: 'Creating rhythm', roles: ALL_ROLES },
  { id: 'execute', label: 'Execute', short: 'Execute', sub: 'Work, results', roles: ALL_ROLES },
  { id: 'conviction', label: 'Survey', short: 'Survey', sub: 'Is it holding?', roles: ['leader', ...EDITORS] }
];

// Back's words for each page and record kind.
const VIEW_NAME = { home: 'Home', clarity: 'Name', cadence: 'Practice', execute: 'Execute', connection: 'Recognize', conviction: 'Survey', mine: 'Commitments', wall: 'Awards', inbox: 'Inbox', admin: 'Admin' };
const RECORD_NAME = { story: 'story', recognition: 'recognition', iteration: 'session', award: 'award', ritual: 'ritual', placement: 'system', system: 'system', rhythm: 'rhythm', value: 'value', weekly: 'weekly email', weeklydesk: 'weekly email', recommend: 'recommendations' };

// Each page has its own address (R10.8), so refresh, Back and shared links
// keep your place: /name, /execute/issues, /behavior/<id>, /record/story/<id>.
const SLUG = { clarity: 'name', cadence: 'practice', connection: 'recognize', conviction: 'survey' };
const UNSLUG = Object.fromEntries(Object.entries(SLUG).map(([a, b]) => [b, a]));
const EXEC_SLUG = { issue: 'issues', decision: 'decisions', commitment: 'action-items', themes: 'themes', measures: 'measures', rocks: 'rocks' };
const EXEC_UNSLUG = Object.fromEntries(Object.entries(EXEC_SLUG).map(([a, b]) => [b, a]));
function pathOf(view, behaviorId, detail) {
  if (window.__cpItemId) return `/item/${window.__cpItemId}`;
  if (view === 'behavior' && behaviorId) return `/behavior/${behaviorId}`;
  if (view === 'record' && detail?.kind === 'tied' && detail.tie) return `/tied/${detail.tie.kind}/${detail.tie.id}`;
  if (view === 'record' && detail?.kind === 'value') return `/value/${detail.id}`;
  if (view === 'record' && detail?.id) return `/record/${detail.kind}/${detail.id}`;
  if (view === 'execute' && window.__cpExecTab && EXEC_SLUG[window.__cpExecTab]) return `/execute/${EXEC_SLUG[window.__cpExecTab]}`;
  if (!view || view === 'home') return '/';
  return `/${SLUG[view] ?? view}`;
}
// Read once, before anything rewrites the address.
const START_PATH = typeof window !== 'undefined' ? window.location.pathname : '/';
const UUID = /^[0-9a-f-]{36}$/i;

// In the header: Commitments and Awards, then Inbox, then Admin (for whoever has it) just left of your picture. A
// phone has no room for Admin there (R11.33): it hides the button and offers Admin in the picture menu instead.
const FOOT = [
  { id: 'wall', label: 'Awards', roles: ALL_ROLES },
  { id: 'mine', label: 'Commitments', roles: ALL_ROLES },
  { id: 'admin', label: 'Admin', roles: EDITORS }
];

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null, busy: false }; }
  static getDerivedStateFromError(error) { return { error, busy: isChunkError(error) && mayRecover() }; }

  componentDidCatch(error) {
    if (isChunkError(error)) recover(error).then((ok) => { if (!ok) this.setState({ busy: false }); });
  }

  reload() {
    if (!isChunkError(this.state.error)) { window.location.reload(); return; }
    this.setState({ busy: true });
    recover(this.state.error, { manual: true });
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.state.busy) return <div className="pad"><p className="lede" role="status">{UPDATING}</p></div>;
    return (
      <div className="pad">
        <h1 className="pagetitle">Something broke</h1>
        <p className="lede">{String(this.state.error.message || this.state.error)}</p>
        <div className="btnrow">
          <button className="btn" onClick={() => this.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}

export default function AppWithBoundary() {
  useEffect(() => installLongPress(), []);   // holding a compact card shows it whole
  return <ErrorBoundary><App /></ErrorBoundary>;
}

/**
 * Links in emails end in ?open=story:<id>, recognition:<id>, billing or awards
 * (R7.2); and from a rhythm's emails, rhythm:<id>, run:<rhythm>:<ritual>:<date>,
 * rsvp:<rhythm>:<date>:<accepted|declined>, iteration:<id>, mine or emailprefs;
 * and from the Monday email, thank:<item>:<person> or raise:<item>. The parameter is read once, kept through sign-in, and acted on as
 * soon as an organization's data has loaded; then it leaves the address bar.
 */
const PENDING_OPEN = (() => {
  try { return new URLSearchParams(window.location.search).get('open'); } catch { return null; }
})();
let openHandled = false;

// An Undo link from the email Miles sends after reading a reply: ?undo=<id>.
const UNDO_ID = (() => {
  try { return new URLSearchParams(window.location.search).get('undo'); } catch { return null; }
})();

// An emailed invitation to join an organization, for someone who already has an account: ?join=<token>.
const JOIN = (() => {
  try { return new URLSearchParams(window.location.search).get('join'); } catch { return null; }
})();

/** Undoes one change a reply made, signed in or not, and says what happened. */
function UndoPage({ id }) {
  const [res, setRes] = useState(null);
  useEffect(() => {
    undoEmailChange(id).then(setRes).catch((e) => setRes({ ok: false, message: e.message }));
  }, [id]);
  const home = () => { window.location.href = res?.open || window.location.pathname; };
  return (
    <div className="undopage">
      <div className="undocard">
        <p className="sublabel">Culture Portal · Undo</p>
        {!res ? <h2>Undoing…</h2> : (
          <>
            <h2>{res.ok ? res.message : 'Not undone'}</h2>
            {res.label && <p className="meta">{res.ok ? 'You undid: ' : 'The change: '}{res.label}</p>}
            {!res.ok && <p>{res.message}</p>}
            <div className="btnrow"><button className="btn" onClick={home}>Open it in the portal</button></div>
          </>
        )}
      </div>
    </div>
  );
}

/** Records an emailed or saved link may point at, checked before opening so a removed one says so. */
const CHECKED = ['item', 'story', 'recognition', 'award', 'theme', 'measure', 'behavior'];

function OpenLink({ ctx }) {
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  // A link inside the portal (the weekly email's) opens as the same link from an email would.
  useEffect(() => {
    const on = (e) => openTarget(ctxRef.current, String(e.detail ?? ''));
    window.addEventListener('cp-target', on);
    return () => window.removeEventListener('cp-target', on);
  }, []);
  useEffect(() => {
    if (openHandled) return;
    if (!PENDING_OPEN) {
      openHandled = true;
      const [seg, a, b] = START_PATH.split('/').filter(Boolean);
      if (!seg) return;
      if (seg === 'behavior' && UUID.test(a ?? '')) ctx.openBehavior(a);
      else if (seg === 'value' && UUID.test(a ?? '')) ctx.openRecord('value', a);
      else if (seg === 'record' && a && UUID.test(b ?? '')) ctx.openRecord(a, b);
      else if (seg === 'tied' && a && UUID.test(b ?? '')) ctx.openTied({ kind: a, id: b, name: null });
      else if (seg === 'item' && UUID.test(a ?? '')) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: a } })), 0);
      else if (seg === 'execute') ctx.goto('execute', a && EXEC_UNSLUG[a] ? { execute: { tab: EXEC_UNSLUG[a] } } : undefined);
      else if (VIEW_NAME[UNSLUG[seg] ?? seg]) ctx.goto(UNSLUG[seg] ?? seg);
      return;
    }
    openHandled = true;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('open');
      window.history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch { /* the address bar is cosmetic */ }
    openTarget(ctx, PENDING_OPEN);
  }, []);
  return null;
}

async function openTarget(ctx, target) {
    const [kind, id, a, b] = target.split(':');
    if (CHECKED.includes(kind) && UUID.test(id ?? '') && !(await recordExists(kind, id))) { showToast("That isn't there any more, or you can't see it."); return; }
    if (kind === 'home') ctx.goto('home');
    else if (kind === 'weekly' && UUID.test(id ?? '')) ctx.openRecord('weekly', id);
    else if (kind === 'weekly_preview' && UUID.test(id ?? '')) ctx.openRecord('weeklydesk', id);
    else if (kind === 'recommend') ctx.openRecord('recommend', ctx.org.id);
    else if (['story', 'recognition', 'iteration', 'award'].includes(kind) && id) ctx.openRecord(kind, id);
    else if (['ritual', 'theme', 'measure', 'system', 'team', 'value'].includes(kind) && id) { if (a) window.__cpPending = { kind, id, action: a }; ctx.openRecord(kind, id); }
    else if (kind === 'behavior' && id && a === 'practice') { window.__cpPractice = { id, part: b }; ctx.openBehavior(id); window.dispatchEvent(new Event('cp-practice')); }
    else if (kind === 'behavior' && id) { if (a) window.__cpPending = { kind, id, action: a }; ctx.openBehavior(id); }
    else if (kind === 'billing') {
      // With a plan chosen on /pricing, the plan screen opens with it picked out. Nothing is charged by opening it.
      const pick = planChoice({ plan: id, people: a, billing: b });
      if (pick) window.__cpPlanPick = pick;
      ctx.goto('admin', { tab: 'billing' });
    }
    // From a trial's last emails: Home, with the handout ready to open (a new window needs a click).
    else if (kind === 'handout') { window.__cpHandout = true; ctx.goto('home'); }
    // From a team result in the surveys app: Build your culture, or Practice where it isn't on.
    else if (kind === 'culture') { const s = (ctx.systems ?? []).find((x) => x.seeded_from === 'culture_gather'); if (s) ctx.openRecord('system', s.id); else ctx.goto('cadence'); }
    else if (kind === 'awards') ctx.goto('wall');
    else if (kind === 'name') ctx.goto('clarity');
    else if (kind === 'inbox') ctx.goto('inbox');
    else if (kind === 'mine') ctx.goto('mine');
    else if (kind === 'emailprefs') ctx.openEmailPrefs();
    // From the Monday email: thank someone, or raise a pattern. Each opens its form, filled in; nothing is saved until you post it.
    else if (kind === 'thank' && UUID.test(id ?? '') && UUID.test(a ?? '')) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: { seed: thankSeed((ctx.items ?? []).find((x) => x.id === id), a) } })), 0);
    else if (kind === 'raise' && keepsKind(ctx.org, 'issue') && UUID.test(id ?? '')) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-new-item', { detail: { seed: { kind: 'issue', level: 'org', parent_id: id } } })), 0);
    else if (kind === 'item' && id) {
      setTimeout(() => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id } })), 0);
      // A round's email lands on the item's Proposals.
      if (a) window.__cpPending = { kind: 'item', id, action: a };
    }
    else if (kind === 'rhythm' && id) { if (a) window.__cpPending = { kind, id, action: a }; ctx.openRecord('rhythm', id); }
    // A review's recap, or the settling of one.
    else if (kind === 'howto') setTimeout(() => window.dispatchEvent(new CustomEvent('cp-howto', { detail: { id: UUID.test(id ?? '') ? id : null } })), 0);
    else if (kind === 'review' && UUID.test(id ?? '')) setTimeout(() => window.dispatchEvent(new CustomEvent('cp-review', { detail: { mode: a === 'settle' ? 'settle' : 'recap', id } })), 0);
    else if (kind === 'async' && id) ctx.openLive(id, a || b ? { ritualId: a || null, miles: b === 'miles', decide: b === 'decide' } : null);
    else if (kind === 'run' && id && a) ctx.openRhythm(id, { ritualId: a, date: b ?? null });
    else if (kind === 'rsvp' && id && a && ['accepted', 'declined'].includes(b)) {
      setRsvp(id, a, ctx.userId, b)
        .then(() => showToast(b === 'accepted' ? "You're coming. Thanks for saying." : "Thanks for saying. You're marked as absent, told us."))
        .catch((e) => showToast(e.message));
      ctx.openRhythm(id);
    }
}

function App() {
  // undefined until the saved sign-in has been read; null when nobody is signed in.
  const [session, setSession] = useState(undefined);
  const [orgs, setOrgs] = useState([]);
  const [orgsReady, setOrgsReady] = useState(false);
  const [join, setJoin] = useState(JOIN ? { token: JOIN } : null); // { token, info } while an invitation is open
  useEffect(() => {
    if (!JOIN) return;
    orgInviteInfo(JOIN).then((info) => setJoin((j) => j && { ...j, info: info ?? null })).catch(() => setJoin((j) => j && { ...j, info: null }));
  }, []);
  const [org, setOrg] = useState(null);
  const [data, setData] = useState(null);
  const [view, setView] = useState('home');
  const [navN, setNavN] = useState(0);
  const [behaviorId, setBehaviorId] = useState(null);
  const [detail, setDetail] = useState(null); // { kind, id } for a record's own page
  const [history, setHistory] = useState([]); // where Back should return to
  // Arriving from a password reset email: the link says ?reset=1, and Supabase
  // adds its own marker. Either way the person must choose a password first.
  const [recovering, setRecovering] = useState(() => {
    const url = window.location.search + window.location.hash;
    return ARRIVED_FROM_RESET || /[?&]reset=1/.test(url) || /type=recovery/.test(url);
  });

  // Supabase's own signal, which arrives however the return address was formed.
  useEffect(() => {
    const sub = onPasswordRecovery(() => setRecovering(true));
    return () => sub.unsubscribe();
  }, []);
  const [error, setError] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [milesOpen, setMilesOpen] = useState(false);
  // What is off here (R11.23), read again when the organization's systems change.
  const [off, setOff] = useState(null);
  const [offKey, setOffKey] = useState(null);
  const [offTurn, setOffTurn] = useState(0);
  useEffect(() => {
    let live = true;
    if (org?.id) getOffState(org.id).then((s) => { if (live) setOff(s ? { ...s, org: org.id } : null); }).catch(() => {});
    return () => { live = false; };
  }, [org?.id, org?.execute_enabled, org?.rhythms_enabled, offTurn]);
  // The organization's own color on buttons (R11.33). Set on the whole page, so dialogs drawn outside the shell have it too.
  useEffect(() => wearColor(org?.accent), [org?.accent]);
  // Full screen: the side menu can fold to its icons.
  const [railMin, setRailMin] = useState(() => { try { return localStorage.getItem('cp.railmin') === '1'; } catch { return false; } });
  const toggleRail = () => setRailMin((v) => { try { localStorage.setItem('cp.railmin', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  // A New form asked Miles to help draft it; the form registers where a draft goes.
  const [milesDraft, setMilesDraft] = useState(null);
  const [draftTarget, setDraftTarget] = useState(null);
  useEffect(() => { document.body.classList.toggle('miles-open', milesOpen); }, [milesOpen]);
  // Once someone is signed in and their first screen is up, fetch the other screens.
  const drawn = !!session && !!data;
  useEffect(() => (drawn ? prefetchScreens({ execute: !!org?.execute_enabled }) : undefined), [drawn]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  // The Inbox's Drafts tab opens them all (R10.8).
  useEffect(() => { const o = (e) => setDraftsOpen(e.detail ?? true); window.addEventListener('cp-drafts', o); return () => window.removeEventListener('cp-drafts', o); }, []);
  const [emailOpen, setEmailOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // What the browser's Back button should do, read fresh on every press.
  const navRef = useRef(null);
  // On every screen, signed in or not: Back never leaves the portal without asking.
  useBackGuard(true, navRef);
  // An item opens over the page; knowing which one lights its section in the menu.
  const [, setItemOpen] = useState(null);
  // Keep the address in step with the page; no new history entries (the back guard owns those).
  useEffect(() => {
    const sync = () => {
      const p = pathOf(view, behaviorId, detail);
      if (window.location.pathname !== p) { try { window.history.replaceState(window.history.state, '', p + window.location.search + window.location.hash); } catch { /* cosmetic */ } }
    };
    sync();
    const moved = () => { sync(); setItemOpen(window.__cpItemId ?? null); };
    window.addEventListener('cp-path', moved);
    return () => window.removeEventListener('cp-path', moved);
  }, [view, behaviorId, detail]);
  // Bumped by "Take the Survey" to bring the pulse back even after it was dismissed;
  // `all` asks for every behavior the person has left this round.
  const [pulseAsk, setPulseAsk] = useState({ n: 0, all: false });
  const [viewTeam, setViewTeam] = useState(null);
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [liveId, setLiveId] = useState(null);
  const [liveAt, setLiveAt] = useState(null);     // { ritualId, miles } from an email link

  useEffect(() => {
    // Coming back to the tab announces the same sign-in again. Only a different person is a new session.
    const take = (s) => {
      foldsBelongTo(s?.user?.id ?? null);
      setSession((now) => (now && s && now.user?.id === s.user?.id ? now : s));
    };
    getSession().then((s) => take(s ?? null)).catch(() => take(null));
    const { data: sub } = onAuthChange(take);
    return () => sub.subscription.unsubscribe();
  }, []);
  // Away for five minutes or more: bring everything up to date on return. A shorter look elsewhere leaves the page as it was.
  useEffect(() => {
    if (!session) return undefined;
    let left = document.hidden ? Date.now() : null;
    const on = () => {
      if (document.hidden) { left ??= Date.now(); return; }
      const away = left ? Date.now() - left : 0;
      left = null;
      if (away < AWAY_MS) return;
      listMyOrganizations().then((list) => {
        setOrgs(list);
        setOrg((current) => (current ? list.find((o) => o.id === current.id) ?? null : null));
      }).catch((e) => console.warn(e));
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [session]);

  useEffect(() => {
    if (!session) { setOrgs([]); setOrgsReady(false); setOrg(null); setData(null); setView('home'); setBehaviorId(null); setDetail(null); setHistory([]); return; }
    listMyOrganizations()
      .then((list) => {
        setOrgs(list); setOrgsReady(true);
        setOrg((current) => {
          if (current) return list.find((o) => o.id === current.id) ?? null;
          // A super user picks which organization to work in rather than
          // being dropped into whichever sorted first.
          if (list.length > 1 && list[0]?.isSuper) return null;
          return list[0] ?? null;
        });
      })
      .catch((e) => setError(e.message));
  }, [session]);

  // The first screen needs only what Home and the top bar show. Everything
  // else loads right after it paints, in groups; a group is fetched once and
  // kept, and screens that need one early call ctx.ensure(name).
  const groupsRef = useRef({ org: null, loaded: new Set(), pending: new Map() });
  const soft = (p, fallback) => p.catch((e) => { console.warn(e); return fallback; });
  const GROUPS = {
    // Awards: the types and what has been given.
    awards: async (o) => { const [awardTypes, grants] = await Promise.all([soft(listAwardTypes(o.id), []), soft(listAwardGrants(o.id, WITH_DRAFTS), [])]); return (d) => ({ ...d, awardTypes, grants: published(grants), drafts: { ...d.drafts, grants: drafts(grants) } }); },
    // What the badges and fluency rings are made of.
    activity: async (o) => {
      const h = historyRef.current;
      const [recognitions, stories, fluencyMarks, adopted] = await Promise.all([soft(listRecognitions(o.id, { ...WITH_DRAFTS, since: h.since }), []), soft(listStories(o.id, { ...WITH_DRAFTS, since: h.since }), []), soft(listMyFluencyMarks(o.id), []), soft(listAdoptedProposals(o.id), [])]);
      return (d) => ({ ...d, activity: { ...d.activity, recognitions: withOlder(published(recognitions), h.rows.recognitions, 'created_at'), stories: withOlder(published(stories), h.rows.stories, 'created_at'), fluencyMarks, adopted }, drafts: { ...d.drafts, recognitions: drafts(recognitions), stories: drafts(stories) } });
    },
    // The older sessions, recognition and stories in full, once a list reaches or searches them.
    history: async (o) => {
      const h = historyRef.current;
      const rows = await fullHistory(o.id, h.since);
      h.full = true; h.rows = rows;
      return (d) => ({ ...d, activity: { ...d.activity, ...Object.fromEntries(Object.entries(HISTORY_AT).map(([k, at]) => [k, withOlder(d.activity[k].filter((r) => !r.slim), rows[k], at)])) } });
    },
    // Execute: themes and rocks, measures, saved list filters.
    strategy: async (o) => { const [strategy, measures, ritualFilters] = await Promise.all([soft(listStrategy(o.id), EMPTY_STRATEGY), soft(listMeasures(o.id), []), soft(listRitualFilters(o.id), [])]); return (d) => ({ ...d, strategy, measures, ritualFilters }); },
    // Read with Practice off too: what was set up stays readable.
    rhythms: async (o) => { const rhythms = await soft(listRhythms(o.id), []); return (d) => ({ ...d, rhythms }); },
    counts: async (o) => { const counts = await soft(listRecordCounts(o.id), {}); return (d) => ({ ...d, counts }); },
    // Only the Awards wall draws on how spread out the pulse was.
    spread: async (o) => { const pulseSpread = await soft(getPulseSpreadByRound(o.id), []); return (d) => ({ ...d, activity: { ...d.activity, pulseSpread } }); }
  };
  // Read again when the systems or rhythms change, not when they first arrive.
  const seenSets = useRef({});
  const systemsNow = data?.systems;
  const rhythmsNow = groupsRef.current?.loaded.has('rhythms') ? data?.rhythms : undefined;
  useEffect(() => {
    const was = seenSets.current;
    // (The second half of a first load hands over the same systems in a new list.)
    if (was.org === org?.id && !was.pending && ((was.systems && systemsNow !== was.systems) || (was.rhythms && rhythmsNow !== was.rhythms))) setOffTurn((n) => n + 1);
    seenSets.current = { org: org?.id, systems: systemsNow, rhythms: rhythmsNow, pending: !!data?.pending };
  }, [org?.id, systemsNow, rhythmsNow, data?.pending]);
  const ensure = useCallback((name, force = false) => {
    const g = groupsRef.current;
    if (!org || g.org !== org.id) return Promise.resolve();
    if (!force && g.loaded.has(name)) return Promise.resolve();
    if (g.pending.has(name)) return g.pending.get(name);
    const p = GROUPS[name](org).then((apply) => { if (groupsRef.current.org === org.id) { g.loaded.add(name); setData((d) => d && apply(d)); } })
      .finally(() => g.pending.delete(name));
    g.pending.set(name, p);
    return p;
  }, [org]);

  // What the last load brought, so later fetches need no second lookup for names: { behaviors, rituals, systems }.
  const libraryRef = useRef(null);
  // Records before `since`: `rows` without their text, or in full once `full`.
  const historyRef = useRef({ since: null, full: false, rows: NO_HISTORY });
  // Asks for the older rows again, after a change or on a reload. `lib` may still be loading.
  const refreshHistory = useCallback(async (lib) => {
    const h = historyRef.current;
    try {
      if (h.full) { const rows = await fullHistory(org.id, h.since); if (h === historyRef.current) h.rows = rows; return; }
      const raw = await getActivityHistory(org.id, h.since);
      const names = await lib;
      if (h === historyRef.current && !h.full) h.rows = shapeHistory(raw, names);
    } catch (e) {
      console.warn(e);
      // Badges read all of history: without the summary, load the older records themselves once.
      if (h.rows === NO_HISTORY) { const rows = await fullHistory(org.id, h.since).catch(() => null); if (rows && h === historyRef.current) { h.full = true; h.rows = rows; } }
    }
  }, [org]);
  const load = useCallback(async () => {
    if (!org) return;
    try {
      const g = groupsRef.current;
      const first = g.org !== org.id;
      // Everything refreshActivity would fetch is on its way, so a screen opening in the next minute need not ask again.
      lastActivity.current = Date.now();
      if (first) {
        g.org = org.id; g.loaded = new Set(); g.pending = new Map();
        historyRef.current = { since: new Date(Date.now() - Math.max(120, 2 * (org.recent_days ?? 45)) * 86400000).toISOString(), full: false, rows: NO_HISTORY };
      }
      // Tier 1: what Home and the top bar show. Behaviors and iterations load
      // together (the runs reuse the behaviors instead of asking again).
      const bp = listBehaviors(org.id);
      const sp = listSystemCategories(org.id);
      const rp = listRituals(org.id);
      const lib = Promise.all([bp, sp, rp]).then(([behaviors, systems, rituals]) => ({ behaviors, systems, rituals }));
      lib.catch(() => { /* reported by the load below */ });
      // What Home's first screen is made of, and what only other screens and the badges need (R11.33). Both are
      // asked for at once; on a first load that lands on Home, Home draws as soon as the first group is in.
      const essentials = Promise.all([
        listValues(org.id), sp, bp,
        rp, listCategories(),
        soft(listPeople(org.id), []), soft(listTeams(org.id), []), soft(listTeamMembers(org.id), []),
        soft(trialState(org.id), null)
      ]);
      const others = Promise.all([
        soft(listItems(org.id), []),
        soft(listIterations(org.id, { ...WITH_DRAFTS, since: historyRef.current.since, behaviors: bp.catch(() => null) }), []),
        soft(getPulseStatus(org.id), null), soft(listMyNoticeReads(), []), refreshHistory(lib), soft(listTeamUnread(org.id), [])
      ]);
      others.catch(() => { /* reported when awaited below */ });
      const [values, systems, rawBehaviors, rawRituals, categories, people, teams, teamMembers, trial] = await essentials;
      libraryRef.current = { behaviors: rawBehaviors, systems, rituals: rawRituals };
      const { behaviors, rituals } = shapeLibrary({ behaviors: rawBehaviors, values, systems, rituals: rawRituals });
      const show = ([items, iterations, pulseStatus, noticeReads, , teamUnread], pending) => setData((d) => {
        const keep = (first && (pending || !d?.pending)) || !d ? null : d;
        return {
          // The later groups start empty on a first load, and keep what they held on a reload.
          counts: keep?.counts ?? {}, awardTypes: keep?.awardTypes ?? [], strategy: keep?.strategy ?? EMPTY_STRATEGY, measures: keep?.measures ?? [],
          ritualFilters: keep?.ritualFilters ?? [], rhythms: keep?.rhythms ?? [],
          launchHeld: !!trial?.launch_held,
          pending,
          values, behaviors: behaviors.filter((b) => !b.is_draft), draftBehaviors: behaviors.filter((b) => b.is_draft), categories, people, teamMembers, noticeReads, teamUnread, items,
          // Pickers and team views use the active teams; archived ones keep their pages (allTeams).
          teams: teams.filter((t) => !t.archived), allTeams: teams,
          // Archived systems and rituals stay in the record; pickers and lists use the active ones.
          allSystems: systems, systems: systems.filter((x) => !x.archived),
          allRituals: rituals, rituals: rituals.filter((x) => !x.archived),
          grants: keep?.grants ?? [],
          activity: { iterations: withOlder(published(iterations), historyRef.current.rows.iterations, 'held_at'), recognitions: keep?.activity.recognitions ?? [], stories: keep?.activity.stories ?? [],
            fluencyMarks: keep?.activity.fluencyMarks ?? [], pulseStatus, pulseSpread: keep?.activity.pulseSpread ?? [], adopted: keep?.activity.adopted ?? [] },
          drafts: { iterations: drafts(iterations), recognitions: keep?.drafts.recognitions ?? [], stories: keep?.drafts.stories ?? [], grants: keep?.drafts.grants ?? [] }
        };
      });
      // A link to some other page waits for everything, as before: it may point at something not in yet.
      if (first && !PENDING_OPEN && START_PATH === '/') show([[], [], null, [], null, []], true);
      const rest = await others;
      if (g.org !== org.id) return; // another organization was picked meanwhile
      show(rest, false);
      // Tier 2, once Home is up: the groups a reload already had are fetched again; a first load fetches all but the Awards wall's.
      const names = first ? ['activity', 'strategy', 'awards', 'rhythms', 'counts'] : [...g.loaded].filter((n) => n !== 'history');
      names.forEach((n) => ensure(n, true));
    } catch (e) { setError(e.message); }
  }, [org, ensure, refreshHistory]);

  useEffect(() => { load(); }, [load]);
  // A session going live, opening, ending or closing anywhere in the org shows
  // without a reload. Only a change of status reloads: a live session's row
  // also changes each time its facilitator moves a block, and that needn't
  // send every open portal back for the org's lists.
  const seenStatus = useRef({});
  useEffect(() => {
    if (!org) return undefined;
    let t = null;
    let n = null;
    seenStatus.current = {};
    const stop = subscribeOrgLive(org.id, (row) => {
      if (!row?.id) return;
      const was = seenStatus.current[row.id];
      seenStatus.current[row.id] = row.status ?? null;
      if (was === (row.status ?? null)) return;
      if (['live', 'open', 'closed'].includes(row.status) || was) { clearTimeout(t); t = setTimeout(() => refreshActivity?.({ recent: true }), 400); }
    }, () => {
      clearTimeout(n);
      n = setTimeout(() => listItems(org.id).then((items) => setData((d) => ({ ...d, items }))).catch(() => {}), 600);
    });
    return () => { clearTimeout(t); clearTimeout(n); stop(); };
  }, [org?.id]);
  // The team you last picked for team views, per organization.
  useEffect(() => {
    try { setViewTeam(org ? localStorage.getItem(`cp.viewTeam.${org.id}`) || null : null); } catch { setViewTeam(null); }
  }, [org?.id]);

  /**
   * Just the activity behind the badges and fluency rings, without reloading
   * content. Pages that show rings call it when they open, so a practice read
   * or recorded elsewhere shows up when you come back.
   */
  const lastActivity = useRef(0);
  const refreshActivity = useCallback(async (opts = {}) => {
    if (!org) return;
    // A screen just opening asks with ifStale and skips when the data is under a minute old.
    // Anything that changed something asks with no argument and always refetches, the older records too.
    if (opts?.ifStale && Date.now() - lastActivity.current < 60000) return;
    lastActivity.current = Date.now();
    const soft2 = (p, fallback) => p.catch(() => fallback);
    const g = groupsRef.current;
    const h = historyRef.current;
    const span = { ...WITH_DRAFTS, since: h.since };
    const [iterations, recognitions, stories, fluencyMarks, pulseStatus, pulseSpread, grants, adopted] = await Promise.all([
      soft2(listIterations(org.id, { ...span, behaviors: libraryRef.current?.behaviors }), null), soft2(listRecognitions(org.id, span), null),
      soft2(listStories(org.id, span), null),
      soft2(listMyFluencyMarks(org.id), null), soft2(getPulseStatus(org.id), null),
      g.loaded.has('spread') ? soft2(getPulseSpreadByRound(org.id), null) : null, soft2(listAwardGrants(org.id, WITH_DRAFTS), null),
      soft2(listAdoptedProposals(org.id), null),
      opts?.ifStale || opts?.recent || !libraryRef.current ? null : refreshHistory(libraryRef.current)
    ]);
    if (h !== historyRef.current) return; // another organization was picked meanwhile
    // Anything that failed to load keeps what was there before.
    const pick = (rows, split, before) => (rows ? split(rows) : before);
    setData((d) => d && ({
      ...d,
      grants: pick(grants, published, d.grants),
      activity: {
        iterations: pick(iterations, (r) => withOlder(published(r), h.rows.iterations, 'held_at'), d.activity.iterations),
        recognitions: pick(recognitions, (r) => withOlder(published(r), h.rows.recognitions, 'created_at'), d.activity.recognitions),
        stories: pick(stories, (r) => withOlder(published(r), h.rows.stories, 'created_at'), d.activity.stories),
        fluencyMarks: fluencyMarks ?? d.activity.fluencyMarks,
        pulseStatus: pulseStatus ?? d.activity.pulseStatus,
        pulseSpread: pulseSpread ?? d.activity.pulseSpread,
        adopted: adopted ?? d.activity.adopted
      },
      drafts: {
        iterations: pick(iterations, drafts, d.drafts.iterations),
        recognitions: pick(recognitions, drafts, d.drafts.recognitions),
        stories: pick(stories, drafts, d.drafts.stories),
        grants: pick(grants, drafts, d.drafts.grants)
      }
    }));
  }, [org, refreshHistory]);

  if (UNDO_ID) return <UndoPage id={UNDO_ID} />;
  if (VERIFY) return <Suspense fallback={null}><EmailLink token={VERIFY} /></Suspense>;
  // Nothing until we know who this is, so the sign-in page only loads for someone signed out.
  if (session === undefined) { navRef.current = null; return null; }
  // The old trial address. Framed in another site it stays here, where the button opens /start full size.
  if (!session && window.self === window.top && startAddress(window.location.search)) { window.location.replace(startAddress(window.location.search)); return null; }
  if (!session) { navRef.current = null; return <><Suspense fallback={null}><SignIn invite={join?.info ?? null} /></Suspense><ConfirmHost /></>; }
  if (recovering) return (
    <Suspense fallback={null}><SetNewPassword onDone={() => {
      setRecovering(false);
      // Drop the reset markers so a reload does not ask again.
      window.history.replaceState(null, '', window.location.pathname);
    }} /></Suspense>
  );
  if (error) return (
    <div className="pad">
      <p className="empty">{error}</p>
      <div className="btnrow">
        <button className="btn" onClick={() => window.location.reload()}>Try again</button>
        <button className="btn ghost" onClick={() => { setError(null); signOut(); }}>Sign out</button>
      </div>
    </div>
  );
  if (join) {
    if (join.info === undefined) return <div className="pad"><Loading page /></div>;
    return (
      <Suspense fallback={null}><JoinInvite info={join.info} token={join.token} email={session.user?.email} onDone={async (joined) => {
        window.history.replaceState(null, '', '/');
        if (joined) { const list = await listMyOrganizations(); setOrgs(list); setOrg(list[0] ?? null); }
        setJoin(null);
      }} /></Suspense>
    );
  }
  // A super user with organizations always chooses one, even when there is only one.
  if (!org && (orgs.length > 1 || (orgs.length === 1 && orgs.isSuper))) {
    navRef.current = null;
    return (<><ChooseOrg orgs={orgs} onPick={(o) => { setOrg(o); setView(o.isSuper ? 'admin' : 'home'); }} /><ConfirmHost /></>);
  }
  if (!org && !orgsReady) return <div className="pad"><Loading page /></div>;
  if (!org) return (
    <Suspense fallback={null}><NoOrg email={session.user?.email} name={session.user?.user_metadata?.display_name} superAdmin={!!orgs.isSuper}
      onJoined={async () => { const list = await listMyOrganizations(); setOrgs(list); setOrg(list[0] ?? null); }} /><ConfirmHost /></Suspense>
  );
  if (!data) return <div className="pad"><Loading page /></div>;

  // The role comes from the membership record. Nobody picks their own.
  const role = org.role;
  const isSuper = !!org.isSuper;
  // Execute is switched on per org. With the switch off, the org keeps its
  // action items, and sees no measures, themes, rocks, issues or decisions.
  // Nothing is deleted. Miles is always on.
  const r8 = !!org.execute_enabled;
  setSocialOrg(org);
  // Off and offered: leaders and up still see Execute, marked Off.
  const offState = off?.org === org.id ? off : null;
  const offExecute = !r8 && (role !== 'member' || isSuper) && offFeatures(offState).some((f) => f.key === 'execute');
  // What was built before Execute went off stays, view only, for whoever could see it.
  const oldWork = !!offState?.execute_view && hasExecuteWork(data);
  const showExecute = r8 || oldWork;
  // Practice's tab is marked off for leaders and up, and for members where there is work to see.
  const practiceOff = (!org.rhythms_enabled || !!offState?.practice_view) && (role !== 'member' || isSuper || hasPracticeWork({ ...data, rhythms: data.rhythms }));
  const nav = NAV.filter((n) => n.roles.includes(role) && (n.id !== 'execute' || showExecute || offExecute))
    .map((n) => ((n.id === 'execute' && (!r8 || offState?.execute_view)) || (n.id === 'cadence' && practiceOff) ? { ...n, off: true } : n));
  const foot = FOOT.filter((n) => n.roles.includes(role) && n.id !== 'admin');
  const admin = FOOT.find((n) => n.id === 'admin' && n.roles.includes(role));
  const term = termFor(org);
  const userId = session?.user?.id ?? null;
  const me = data.people.find((p) => p.user_id === userId) ?? null;
  // Every team you're on now. The team views (Home, Awards, lists) show the
  // one you picked last, or your first.
  const myTeamIds = (data.teamMembers ?? []).filter((m) => m.user_id === userId && !m.left_on).map((m) => m.team_id);
  const myTeams = data.teams.filter((t) => myTeamIds.includes(t.id));
  const viewTeamId = myTeamIds.includes(viewTeam) ? viewTeam : (myTeams[0]?.id ?? null);
  // A rhythm for a team follows the team's people now; one for the org, everyone in it.
  const inOrg = data.people.filter((p) => p.in_org !== false);
  const rhythms = (data.rhythms ?? []).map((r) => (r.audience === 'team'
    ? { ...r, people: (data.teamMembers ?? []).filter((m) => m.team_id === r.team_id && !m.left_on).map((m, i) => ({ user_id: m.user_id, position: i })) }
    : r.audience === 'org' ? { ...r, people: inOrg.map((p, i) => ({ user_id: p.user_id, position: i })) } : r));

  // Where you are now, for Back: Execute also remembers its tab (Themes, Measures...).
  const here = () => ({ view, behaviorId, detail, execTab: view === 'execute' ? window.__cpExecTab ?? null : null });
  const execL = labelsFor(org);
  const EXEC_TAB_NAME = { themes: execL.theme?.many, measures: execL.measure?.many, rocks: execL.rock?.many, issue: execL.issue?.many, decision: execL.decision?.many, commitment: execL.commitment?.many };
  // Where Back goes, in words: "Back to Recognize", "Back to the story".
  const prevPage = history[history.length - 1];
  const backLabel = !prevPage ? 'Back to Home'
    : prevPage.view === 'execute' && EXEC_TAB_NAME[prevPage.execTab] ? `Back to Execute › ${EXEC_TAB_NAME[prevPage.execTab]}`
    : prevPage.view === 'behavior' ? `Back to ${(data?.behaviors ?? []).find((b) => b.id === prevPage.behaviorId)?.title ?? `the ${term.one}`}`
      : prevPage.view === 'record' ? `Back to the ${RECORD_NAME[prevPage.detail?.kind] ?? execL[prevPage.detail?.tie?.kind]?.one.toLowerCase() ?? 'record'}`
        : prevPage.view === 'mine' ? `Back to ${execL.commitment.many}`
          : `Back to ${VIEW_NAME[prevPage.view] ?? 'where you were'}`;
  const ctx = {
    org, role, isSuper, off: offState, practiceOff: !!offState?.practice_view, openOff: setOffKey, oneScreen: (system) => oneScreen(offState, system), ...data, measures: showExecute ? data.measures : [], viewOnly: (kind, id) => isViewOnly(offState, data, kind, id), reload: load, refreshActivity, ensure, term, backLabel,
    // Items change often; this refetches only them and the strategy above them.
    refreshItems: async () => {
      const [items, strategy, measures, counts] = await Promise.all([listItems(org.id), listStrategy(org.id), listMeasures(org.id), listRecordCounts(org.id).catch(() => null)]);
      setData((d) => ({ ...d, items, strategy, measures, counts: counts ?? d.counts }));
    },
    refreshCounts: async () => {
      const counts = await listRecordCounts(org.id).catch(() => null);
      if (counts) setData((d) => ({ ...d, counts }));
    },
    openMilesDraft: (d) => { setMilesDraft({ ...d, n: Date.now() }); setMilesOpen(true); },
    openMiles: () => setMilesOpen(true),
    // Miles opened with a question started for you to finish.
    openMilesAsk: (ask) => { setMilesDraft({ ask, n: Date.now() }); setMilesOpen(true); },
    openMilesThread: (thread) => { setMilesDraft(thread ? { thread, n: Date.now() } : null); setMilesOpen(true); },
    draftTarget, setDraftTarget,
    openPulse: (opts) => { setPulseAsk((a) => ({ n: a.n + 1, all: !!opts?.all })); window.scrollTo(0, 0); },
    // Off, nothing reminds or runs from a rhythm; Practice's tabs still list them.
    userId, me, myTeamIds, myTeams, rhythms: org.rhythms_enabled ? rhythms : [], offRhythms: rhythms,
    // The team the team views show; pick another with setViewTeam.
    myTeamId: viewTeamId,
    setViewTeam: (id) => { setViewTeam(id); try { localStorage.setItem(`cp.viewTeam.${org.id}`, id ?? ''); } catch { /* private window */ } },
    openBehavior: (id) => {
      setHistory((h) => [...h, here()]);
      setDetail(null); setBehaviorId(id); setView('behavior'); window.scrollTo(0, 0);
    },
    openRecord: (kind, id) => {
      // A Decide Async on an item lives on the item (R10.7): opening the run opens it.
      const run = kind === 'iteration' && (ctx.activity?.iterations ?? []).find((x) => x.id === id);
      const about = roundAbout(run || null);
      if (about?.kind === 'item') { window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: about.id } })); return; }
      if (about) { ctx.openRecord(about.kind, about.id); return; }
      if (kind === 'behavior') { ctx.openBehavior(id); return; }
      if (kind === 'team') { ctx.openTeam(id); return; }
      if (kind === 'theme' || kind === 'measure') { ctx.openTied({ kind, id, name: null }); return; }
      setHistory((h) => [...h, here()]);
      setDetail({ kind, id }); setView('record'); window.scrollTo(0, 0);
    },
    // A tie chip (value, behavior, theme, team, rock, measure): everything tied to it.
    openTied: (tie) => {
      if (tie.kind === 'measure' && !showExecute) { ctx.goto('home'); return; }
      setHistory((h) => [...h, here()]);
      setDetail({ kind: 'tied', id: `${tie.kind}:${tie.id}`, tie }); setView('record'); window.scrollTo(0, 0);
    },
    // A behavior's Rituals or Systems tag: that list, filtered, with Back to here.
    openList: (tab, behavior) => {
      if (tab === 'packages' && ctx.canEdit) { ctx.goto('admin', { tab: 'packages' }); return; }
      setHistory((h) => [...h, here()]);
      window.__cpCadence = { tab, behavior, back: true };
      setDetail(null); setBehaviorId(null); setView('cadence'); setNavN((n) => n + 1); window.scrollTo(0, 0);
    },
    goto: (to, hint) => {
      // With Execute off there is no Execute: action items have their own page.
      const v = !showExecute && !offExecute && to === 'execute' ? (hint?.execute?.tab === 'commitment' ? 'mine' : 'home') : to;
      setHistory([]); setBehaviorId(null); setDetail(null); setView(v); setNavN((n) => n + 1);
      window.dispatchEvent(new Event('cp-nav'));
      window.__cpAdminTab = hint?.tab ?? null;
      window.__cpCadenceTab = null;   // the rail opens Practice on its first tab; Back keeps the tab you were on
      window.__cpExecute = hint?.execute ?? null;   // { tab, only: { ids, label } } from a Miles link
      window.__cpMineTab = hint?.mine ?? null;      // My commitments' tab, from a due notice on Home
      window.scrollTo(0, 0);
    },
    // Back returns to wherever you came from, however deep the chain went.
    back: () => {
      setHistory((h) => {
        const prev = h[h.length - 1];
        if (!prev) { setView('home'); setBehaviorId(null); setDetail(null); return []; }
        if (prev.view === 'execute' && prev.execTab) window.__cpExecute = { tab: prev.execTab };
        setView(prev.view); setBehaviorId(prev.behaviorId); setDetail(prev.detail);
        window.scrollTo(0, 0);
        return h.slice(0, -1);
      });
    },
    // Teams, who's on them, and everyone's teams, after a join, leave or add.
    refreshTeams: async () => {
      const [teams, teamMembers, people] = await Promise.all([listTeams(org.id), listTeamMembers(org.id), listPeople(org.id)]);
      setData((d) => ({ ...d, teams: teams.filter((t) => !t.archived), allTeams: teams, teamMembers, people }));
    },
    // My teams, opened at a section: 'join' or 'start'.
    openTeams: (section = null) => setTeamsOpen(section || true),
    openLive: (id, at = null) => {
      // A round on a record lives on the record (R10.9): opening the run opens it.
      const run = (ctx.activity?.iterations ?? []).find((x) => x.id === id);
      if (roundAbout(run)) { ctx.openRecord('iteration', id); return; }
      setLiveId(id); setLiveAt(at);
    },
    // A rhythm's page, under Practice, Rhythms; from an email, it can open one ritual's Run It Here.
    openRhythm: (id, run = null) => {
      setHistory((h) => [...h, here()]);
      window.__cpCadence = { tab: 'rhythms', rhythmId: id, run, back: true };
      setDetail(null); setBehaviorId(null); setView('cadence'); setNavN((n) => n + 1); window.scrollTo(0, 0);
    },
    openEmailPrefs: () => setEmailOpen(true),
    // A team's own page, under Practice, Teams.
    openTeam: (id) => {
      setTeamsOpen(false);
      setHistory((h) => [...h, here()]);
      window.__cpCadence = { tab: 'teams', teamId: id, back: true };
      setDetail(null); setBehaviorId(null); setView('cadence'); setNavN((n) => n + 1); window.scrollTo(0, 0);
    },
    // Notices you've just read come off the count on your name badge.
    noticesRead: (ids) => setData((d) => ({ ...d, noticeReads: [...new Set([...(d.noticeReads ?? []), ...ids])] })),
    teamRead: (ids) => setData((d) => ({ ...d, teamUnread: (d.teamUnread ?? []).filter((n) => !ids.includes(n.id)) })),
    canEdit: EDITORS.includes(role) || isSuper,
    // The 6C category tags, on unless the organization switched them off.
    showCats: org.show_categories !== false,
    canLead: role !== 'member' || isSuper,
    // Refetch and re-point at the same organization, so an edit to its name,
    // purpose or behavior of the week shows up immediately.
    refreshOrgs: async () => {
      const list = await listMyOrganizations();
      setOrgs(list);
      setOrg((current) => (current ? list.find((o) => o.id === current.id) ?? null : null));
      return list;
    },
    switchOrg: (id) => {
      const next = orgs.find((o) => o.id === id);
      // The super admin works on the organization they pick, so they land in
      // Admin. Everyone else, admins included, lands on the culture home page.
      if (next) { setOrg(next); setBehaviorId(null); setDetail(null); setHistory([]); setView(next.isSuper ? 'admin' : 'home'); }
    },
    chooseOrg: () => { setOrg(null); setBehaviorId(null); setDetail(null); setHistory([]); }
  };

  // A record that is off (Practice switched off, held, or not on the plan): nothing on its page changes or runs.
  const recordCtx = view === 'record' && ctx.viewOnly(detail?.kind, detail?.id) ? readOnly(ctx) : ctx;
  const section = sectionOf(view, detail, r8);
  navRef.current = { view, depth: history.length, back: ctx.back };
  const owed = owedCount(data.items, userId);
  // The organization's own color. With the starting navy the theme supplies it, lighter on dark surfaces.
  const own = ownColor(org.accent);
  // A phone's search, first in the row, before Awards; wider screens search from the rail. Its
  // empty label holds its icon level with the others'.
  const phoneSearch = (
    <button type="button" className="topbtn phonesearch" aria-label="Search: jump to any page or record" onClick={() => window.dispatchEvent(new Event('cp-jump'))}><span className="navicon" style={{ color: own || 'var(--accent)' }}><Icon name="search" size={18} /></span><span className="tlabel" aria-hidden="true">&nbsp;</span></button>
  );

  return (
    <OneScreen.Provider value={ctx.oneScreen}>
    <div className={`${ctx.showCats ? 'shell' : 'shell hide-cats'}${milesOpen ? ' with-miles' : ''}`} style={own ? { '--accent': own, '--on-accent': textOn(own), '--accent-ink': '#fff' } : undefined}>
      <header className="topbar">
        <button className="brandmark" onClick={() => ctx.goto('home')} title={`${org.name} culture home`}>
          <OrgMark org={org} />
          <span className="orgname">{org.name}</span>
        </button>
        <div className="topnav">
          {phoneSearch}
          {foot.map((n) => (
            <button key={n.id} className="topbtn" aria-current={section === n.id ? 'page' : undefined} onClick={() => ctx.goto(n.id)}>
              <span className="navicon" style={{ color: own || 'var(--accent)' }}><NavIcon id={n.id} /></span>
              <span className="tlabel">{n.id === 'mine' ? labelsFor(org).commitment.many : n.label}</span>
              {n.id === 'mine' && owed > 0 && <span className="countchip" aria-label={`${owed} due or overdue`}>{owed}</span>}
            </button>
          ))}
          {/* Everyone has an Inbox, super admins too (R10.11). */}
          <InboxButton ctx={ctx} current={section === 'inbox'} />
          {admin && (
            <button className="topbtn adminbtn" aria-current={section === 'admin' ? 'page' : undefined} onClick={() => ctx.goto('admin')}>
              <span className="navicon" style={{ color: own || 'var(--accent)' }}><NavIcon id="admin" /></span>
              <span className="tlabel">{admin.label}</span>
            </button>
          )}
          <MeMenu ctx={ctx} section={section} me={me} orgs={orgs} inSession={!!(liveId || liveAt?.draft)}
            onPicture={() => setProfileOpen(true)} onEmail={() => setEmailOpen(true)}
            onPassword={() => setPasswordOpen(true)} onTeams={() => setTeamsOpen(true)} />
          <MilesButton open={milesOpen} onToggle={() => setMilesOpen(!milesOpen)} />
        </div>
      </header>
      <div className="frame">
        <aside className={railMin ? 'rail min' : 'rail'}>
          <button type="button" className="railsearch" onClick={() => window.dispatchEvent(new Event('cp-jump'))} title="Search any page or record (Ctrl K)" aria-label="Search any page or record" aria-keyshortcuts="Control+K Meta+K">
            <span className="navicon" style={{ color: own || 'var(--accent)' }}><Icon name="search" size={16} /></span><span className="railsearchtext">Search</span>
          </button>
          <nav className="mainnav" aria-label="Sections">
            {nav.map((n) => <NavButton key={n.id} n={n} term={term} current={section === n.id} onGo={ctx.goto} accent={own} />)}
          </nav>
          <button type="button" className="railtoggle" onClick={toggleRail} aria-pressed={railMin} aria-label={railMin ? 'Expand the menu' : 'Collapse the menu'} title={railMin ? 'Expand the menu' : 'Collapse the menu'}>
            <span aria-hidden="true">{railMin ? '»' : '«'}</span><span className="railtoggletext">Collapse</span>
          </button>
        </aside>
        <main>
          {!isSuper && <PulseCheck ctx={ctx} ask={pulseAsk} />}
          <LiveNow ctx={ctx} onJoin={setLiveId} />
          {(EDITORS.includes(role) || isSuper) && view !== 'admin' && <BillingBanner ctx={ctx} />}
          <div className={view === 'behavior' || view === 'record' ? 'view wide' : 'view'}>
            <Suspense fallback={<Loading page />}>
            {/* Other screens wait for the rest of the organization, so none of them says "none" too early. */}
            {view !== 'home' && data.pending ? <Loading page /> : <>
            {view === 'home' && <Home key={navN} ctx={ctx} />}
            {view === 'clarity' && <Clarity key={navN} ctx={ctx} />}
            {view === 'behavior' && <Behavior ctx={ctx} id={behaviorId} />}
            {view === 'cadence' && <Cadence key={navN} ctx={ctx} />}
            {view === 'connection' && <Connection key={navN} ctx={ctx} />}
            {view === 'conviction' && <Conviction ctx={ctx} />}
            {view === 'admin' && <Admin key={navN} ctx={ctx} />}
            {view === 'inbox' && <InboxPage key={navN} ctx={ctx} />}
            {view === 'wall' && <TrophyWall key={navN} ctx={ctx} />}
            {view === 'execute' && (offExecute && !oldWork ? <OffPage ctx={ctx} featureKey="execute" /> : <>{!r8 && <OffIntro ctx={ctx} featureKey="execute" />}{r8 && <ViewOnlyBar ctx={ctx} kind="execute" />}<Execute key={navN} ctx={ctx} /></>)}
            {view === 'record' && detail && <ViewOnlyBar ctx={ctx} kind={detail.tie?.kind ?? detail.kind} id={detail.tie?.id ?? detail.id} />}
            {offKey && <Suspense fallback={null}><OffModal ctx={ctx} featureKey={offKey} onClose={() => setOffKey(null)} /></Suspense>}
            {view === 'mine' && <MyCommitments key={navN} ctx={ctx} />}
            {view === 'record' && detail?.kind === 'story' && <StoryPage key={detail.id} ctx={ctx} id={detail.id} />}
            {view === 'record' && detail?.kind === 'recognition' && <RecognitionPage key={detail.id} ctx={ctx} id={detail.id} />}
            {view === 'record' && detail?.kind === 'iteration' && <NoRun.Provider value={recordCtx !== ctx}><IterationPage key={detail.id} ctx={recordCtx} id={detail.id} /></NoRun.Provider>}
            {view === 'record' && detail?.kind === 'award' && <AwardPage key={detail.id} ctx={ctx} id={detail.id} />}
            {view === 'record' && detail?.kind === 'tied' && <TiedPage key={detail.id} ctx={ctx} tie={detail.tie} />}
            {view === 'record' && detail?.kind === 'value' && <ValuePage key={detail.id} ctx={ctx} id={detail.id} />}
            {view === 'record' && detail?.kind === 'ritual' && <NoRun.Provider value={recordCtx !== ctx}><RitualPage key={detail.id} ctx={recordCtx} id={detail.id} /></NoRun.Provider>}
            {view === 'record' && detail?.kind === 'placement' && <NoRun.Provider value={recordCtx !== ctx}><PlacementPage key={detail.id} ctx={recordCtx} id={detail.id} /></NoRun.Provider>}
            {view === 'record' && detail?.kind === 'rhythm' && <NoRun.Provider value={recordCtx !== ctx}><RhythmRecord key={detail.id} ctx={recordCtx} id={detail.id} /></NoRun.Provider>}
            {view === 'record' && detail?.kind === 'system' && <NoRun.Provider value={recordCtx !== ctx}><SystemPage key={detail.id} ctx={recordCtx} id={detail.id} /></NoRun.Provider>}
            {view === 'record' && detail?.kind === 'weekly' && <WeeklyIssuePage key={detail.id} ctx={ctx} id={detail.id} onBack={ctx.back} />}
            {view === 'record' && detail?.kind === 'weeklydesk' && <WeeklyDeskPage key={detail.id} ctx={ctx} id={detail.id} onBack={ctx.back} />}
            {view === 'record' && detail?.kind === 'recommend' && <RecommendationsPage key={ctx.org.id} ctx={ctx} onBack={ctx.back} />}
            </>}
            </Suspense>
          </div>
        </main>
      </div>
      {milesOpen && (
        <Suspense fallback={null}>
          <MilesPanel ctx={ctx} page={{ view, behaviorId, detail }} draft={milesDraft} onClose={() => { setMilesOpen(false); setMilesDraft(null); }} />
        </Suspense>
      )}
      {profileOpen && <ProfileDialog ctx={ctx} onClose={() => setProfileOpen(false)} />}
      {draftsOpen && <Suspense fallback={null}><DraftsDialog ctx={ctx} open={draftsOpen === true ? null : draftsOpen} onClose={() => setDraftsOpen(false)} /></Suspense>}
      <Suspense fallback={null}>
        {teamsOpen && <YourTeams ctx={ctx} section={typeof teamsOpen === 'string' ? teamsOpen : null} onClose={() => setTeamsOpen(false)} />}
        {(liveId || liveAt?.draft) && <LiveSession key={liveId ?? liveAt.draft.started_at} ctx={ctx} iterationId={liveId} draftRun={liveId ? null : liveAt?.draft} startAt={liveAt} onClose={() => { setLiveId(null); setLiveAt(null); refreshActivity?.(); }} />}
      </Suspense>
      {emailOpen && <EmailPrefs org={org} onClose={() => setEmailOpen(false)} />}
      {passwordOpen && <ChangePasswordDialog onClose={() => setPasswordOpen(false)} />}
      <ConfirmHost />
      <TagActionsHost ctx={ctx} />
      <ShareHost ctx={ctx} />
      <NextStepHost ctx={ctx} />
      <OpenLink ctx={ctx} />
      <Jump ctx={ctx} />
    </div>
    </OneScreen.Provider>
  );
}

/**
 * "Live now" above every page: the sessions running live that you're invited
 * to, or that anyone can join, with Join.
 */
function LiveNow({ ctx, onJoin }) {
  // An async run past its deadline closes the first time anyone's portal sees it.
  const overdue = (ctx.activity?.iterations ?? []).filter((it) => it.status === 'open' && it.async_until && new Date(it.async_until) < new Date()).map((it) => it.id).join(',');
  useEffect(() => {
    if (!overdue) return;
    Promise.all(overdue.split(',').map((id) => closeAsync(id).catch(() => {}))).then(() => ctx.refreshActivity?.());
  }, [overdue]);
  // Live for 12 hours at most; an async run while it's open.
  // An unfinished Run It Here stays until it's finished or discarded.
  const live = (ctx.activity?.iterations ?? []).filter((it) => (it.status === 'live'
    && (it.live_here || Date.now() - new Date(it.started_at ?? it.held_at).getTime() < 12 * 3600000)) || (it.status === 'open' && new Date(it.async_until) > new Date()));
  // Only for those it's for: its team or rhythm's people, and whoever the facilitator invited.
  // One you dismiss stays away until you next sign in; Practice, Calendar still lists it, with Join or Resume.
  const [gone, dismiss] = useDismissed();
  const mine = live.filter((it) => liveForMe(ctx, it) && !gone.includes(it.id));
  if (!mine.length) return null;
  // A Decide Async names its item: "Decide Async: Portal colors for the…"
  const aboutOf = (it) => {
    const a = roundAbout(it);
    const lists = { item: ctx.items, measure: ctx.measures, theme: ctx.strategy?.themes, behavior: ctx.behaviors, ritual: ctx.allRituals ?? ctx.rituals, system: ctx.allSystems ?? ctx.systems, rhythm: ctx.rhythms, value: ctx.values };
    const rec = a && (lists[a.kind] ?? []).find((x) => x.id === a.id);
    const t = rec ? rec.title ?? rec.name : null;
    // 30 characters, or up to 40 for an open async run rather than cut a few short.
    const max = it.status === 'open' ? 40 : 30;
    return t ? (t.length > max ? `${t.slice(0, max).trimEnd()}…` : t) : null;
  };
  const nameOf = (it) => (it.about_id ? 'Please weigh in' : null) ?? (ctx.rhythms ?? []).find((x) => x.id === it.rhythm_id)?.name
    ?? (ctx.allSystems ?? ctx.systems).find((s) => s.id === it.system_category_id)?.name
    ?? (ctx.allRituals ?? ctx.rituals).find((r) => r.id === it.ritual_id)?.name ?? 'A session';
  return (
    <>
      {mine.map((it) => {
        const async = it.status === 'open';
        const kind = it.about_kind ?? null;
        const about = aboutOf(it);
        return (
          <Reminder key={it.id} tag={async ? 'Open now' : it.live_here ? 'Unfinished run' : 'Live now'}
            title={<>{nameOf(it)}{about && <span className="aboutname">: {about}</span>}</>}
            note={async ? `${kind ? '' : 'answer '}by ${fmtDayTime(it.async_until)} · from ${it.recorded_by_name ?? 'someone'}`
              : `started ${new Date(it.started_at ?? it.held_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} by ${it.recorded_by_name ?? 'someone'}`}
            action={!async ? (it.live_here ? 'Resume' : 'Join') : kind ? 'Weigh in' : 'Answer'}
            onAction={() => (async && kind ? openThread(kind, it.about_id, 'proposals') : onJoin(it.id))}
            onDismiss={() => dismiss(it.id)} />
        );
      })}
    </>
  );
}

// The section of the menu a page belongs to, so it stays lit on a record or an item.
const RECORD_SECTION = { ritual: 'cadence', system: 'cadence', placement: 'cadence', rhythm: 'cadence', iteration: 'cadence', story: 'connection', recognition: 'connection', award: 'wall', value: 'home' };
const TIED_SECTION = { value: 'clarity', behavior: 'clarity', team: 'cadence' };
function sectionOf(view, detail, execute) {
  // With Execute off, the only items are action items.
  if (window.__cpItemId) return view === 'mine' || !execute ? 'mine' : 'execute';
  if (view === 'behavior') return 'clarity';
  if (view !== 'record') return view;
  return detail?.kind === 'tied' ? TIED_SECTION[detail.tie?.kind] ?? 'execute' : RECORD_SECTION[detail?.kind] ?? view;
}

const WITH_DRAFTS = { includeDrafts: true };
// How long away from the tab before coming back reloads.
const AWAY_MS = 5 * 60000;
const NO_HISTORY = { iterations: [], recognitions: [], stories: [] };
const HISTORY_AT = { iterations: 'held_at', recognitions: 'created_at', stories: 'created_at' };
/** Everything before `since`, text included. */
const fullHistory = async (orgId, since) => {
  const [iterations, recognitions, stories] = await Promise.all([listIterations(orgId, { before: since }), listRecognitions(orgId, { before: since }), listStories(orgId, { before: since })]);
  return { iterations, recognitions, stories };
};
/** Recent rows with the older ones after them, newest first. A row in both is the recent one. */
const withOlder = (recent, older, at) => {
  if (!older.length) return recent;
  const have = new Set(recent.map((r) => r.id));
  return [...recent, ...older.filter((r) => !have.has(r.id))].sort((a, b) => new Date(b[at]) - new Date(a[at]));
};
const EMPTY_STRATEGY = { themes: [], initiatives: [], outcomes: [] };
const published = (rows) => (rows ?? []).filter((r) => !r.is_draft);
const drafts = (rows) => (rows ?? []).filter((r) => r.is_draft);

/**
 * You, in the header: your picture, then a short menu. The organization
 * switcher lives here for the super admin.
 */
function MeMenu({ ctx, section, me, orgs, inSession, onPicture, onEmail, onPassword, onTeams }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const { org, isSuper } = ctx;
  // Closed a moment after the click, so the link is still on the page when the browser follows it.
  const followed = () => setTimeout(() => setOpen(false), 0);

  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  const act = (fn) => () => { setOpen(false); fn(); };
  // My surveys opens in this tab. Leaving a live session would stop it, so then it opens beside it.
  const beside = inSession ? { target: '_blank', rel: 'noopener' } : {};
  // Admin is in this menu on a phone only; wider screens have it in the header.
  const hasAdmin = EDITORS.includes(ctx.role);
  const first = (org.displayName ?? '').split(' ')[0];
  const newTeams = newTeamRows(ctx).length + unreadNotices(ctx).length + unreadTeamPosts(ctx).length;

  return (
    <div className="memenu" ref={box}>
      <button className={`topbtn mebtn${hasAdmin && section === 'admin' ? ' adminhere' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        title="Your picture, password, and sign out">
        <Avatar person={me} name={org.displayName} size={28} />
        <span className="tlabel">{first}</span>
        {newTeams > 0 && (
          <span className="countchip" aria-label={`${newTeams} new in My teams`}>
            {newTeams}
          </span>
        )}
      </button>
      {open && (
        <div className="menupop" role="menu">
          <div className="menuhead">{org.displayName}</div>
          {hasAdmin && <button className="mi adminmi" role="menuitem" onClick={act(() => ctx.goto('admin'))}>Admin</button>}
          {!isSuper && (
            <button className="mi" role="menuitem" onClick={act(onTeams)}>
              My teams{newTeams ? ` (${newTeams} new)` : ''}
            </button>
          )}
          <a className="mi" role="menuitem" href="/checks?account=1" {...beside} onClick={followed}>My surveys</a>
          <button className="mi" role="menuitem" onClick={act(onPicture)}>Change picture</button>
          <button className="mi" role="menuitem" onClick={act(onPassword)}>Change password</button>
          <button className="mi" role="menuitem" onClick={act(onEmail)}>Email preferences</button>
          {isSuper && orgs.length > 1 && (
            <label className="mi misel">
              <span>Organization</span>
              <select value={org.id} onChange={(e) => { setOpen(false); ctx.switchOrg(e.target.value); }}>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
          )}
          <button className="mi" role="menuitem" onClick={act(signOut)}>Sign out</button>
        </div>
      )}
    </div>
  );
}

/**
 * The browser's Back button moves back through the portal: it closes an open
 * dialog first, then returns to the page before. On the home page, with
 * nowhere left to go inside the portal, it asks before leaving. Closing or
 * reloading the tab with a form open asks too.
 *
 * One extra history entry sits above the page's own; every Back lands on the
 * page's entry, and the guard is put straight back.
 */
function useBackGuard(active, navRef) {
  useEffect(() => {
    if (!active) return undefined;
    const GUARD = { cpGuard: true };
    if (!window.history.state?.cpGuard) window.history.pushState(GUARD, '');
    let leaving = false;

    const onPop = async () => {
      if (leaving) return;
      window.history.pushState(GUARD, '');
      if (document.querySelector('.scrim')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        return;
      }
      // A page's own "← Back to …" link is where Back goes.
      const link = document.querySelector('.backlink');
      if (link) { link.click(); return; }
      const nav = navRef.current;
      if (nav && (nav.depth > 0 || nav.view !== 'home')) { nav.back(); return; }
      const ok = await confirmAction({
        title: 'Leave the culture portal?',
        body: "The browser's Back button would take you out of the portal from here. To move around inside it, use the menu, or the ← Back to … link at the top of a page. You stay signed in either way.",
        action: 'Leave the portal', danger: false
      });
      if (!ok) return;
      leaving = true;
      window.history.go(-2);
      // Nowhere to go back to (the portal was the first page in this tab):
      // stay, and put the guard back.
      setTimeout(() => {
        leaving = false;
        if (!window.history.state?.cpGuard) window.history.pushState(GUARD, '');
      }, 700);
    };

    const onUnload = (e) => {
      if (window.__cpAllowUnload || !document.querySelector('.scrim .modal')) return;
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('popstate', onPop);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [active]);
}

/** A section in the rail, with its icon in the organization's highlight color. */
function NavButton({ n, term, current, onGo, accent }) {
  return (
    <button className={n.off ? 'navitem off' : 'navitem'} aria-current={current ? 'page' : undefined} onClick={() => onGo(n.id)} title={n.label}>
      <span className="navicon" style={{ color: accent || 'var(--accent)' }}><NavIcon id={n.id} /></span>
      <span className="navtext">
        <span className="full">{n.label}</span><span className="short">{n.short}</span>{n.off && <span className="srword">, off</span>}
        {n.sub && <small>{typeof n.sub === 'function' ? n.sub(term) : n.sub}</small>}
      </span>
    </button>
  );
}

/** Where a super user starts: which organization am I working in today? */
function ChooseOrg({ orgs, onPick }) {
  return (
    <div className="signin">
      <h1 className="pagetitle">Choose an organization</h1>
      <p className="lede">You have access to all of them. Pick the one you are working in.</p>
      <div className="orgpicker">
        {orgs.map((o) => (
          <button key={o.id} className="orgcard" onClick={() => onPick(o)}>
            <OrgMark org={o} />
            <span className="orgcardname">{o.name}</span>
            <span className="orgcardsub">{o.subtitle}</span>
            <span className="orgcardplan">
              {PLAN_SHORT[o.plan] ?? o.plan}
              {o.billing_cycle ? `, ${o.billing_cycle}` : ''}
              {o.paid_through ? ` / paid through ${o.paid_through}` : ''}
            </span>
          </button>
        ))}
      </div>
      <div className="btnrow"><button className="btn ghost" onClick={signOut}>Sign out</button></div>
    </div>
  );
}

/**
 * For the champion and admins: anything about the plan that needs doing soon,
 * on every page but Admin (which shows it in full).
 */
function BillingBanner({ ctx }) {
  const { org, goto } = ctx;
  const [dismissed, dismiss] = useDismissed();
  const today = billingToday();
  const urgent = billingNotices(org, today).filter((n) => n.level === 'warn');
  if (!urgent.length) return null;
  const { kind } = urgent[0];
  const trial = kind.startsWith('trial');
  // A trial reminder can be put away until the next sign-in; it is back for the last two days.
  const id = trial && kind !== 'trial-ended' ? (accessState(org, today).daysLeft <= 2 ? 'billing-trial-last' : 'billing-trial') : null;
  if (id && dismissed.includes(id)) return null;
  return (
    <div className="billbanner" role="status">
      <span>{urgent[0].text}</span>
      <button className="btn small" onClick={() => goto('admin', { tab: 'billing' })}>{trial ? 'Choose a plan' : 'Plan and billing'}</button>
      {id && <button type="button" className="dismissx" aria-label="Dismiss this trial reminder until you next sign in" title="Dismiss until you next sign in" onClick={() => dismiss(id)}>×</button>}
    </div>
  );
}

/** Anyone can stop portal email. Account and billing email still arrive. */
function EmailPrefs({ org, onClose }) {
  const [on, setOn] = useState(null);
  const [meet, setMeet] = useState(null);
  const [briefs, setBriefs] = useState(null);
  const [own, setOwn] = useState(null);
  const [reply, setReply] = useState(null);
  const [remind, setRemind] = useState(null);
  const [digest, setDigest] = useState(null);
  const [week, setWeek] = useState(null);
  const [off, setOff] = useState([]);
  const [myTeams, setMyTeams] = useState(true);
  const [mine, setMine] = useState(true);
  // Null until known; true while a calendar reads your sessions, or you said it's on yours.
  const [cal, setCal] = useState(null);
  const toast = useToast();
  useEffect(() => {
    myCalendar().then((c) => setCal(c.links > 0 || c.hidden)).catch(() => {});
    getMyEmailPrefs().catch(() => ({ shares: true, meetings: true, briefs: true, async: true, replies: true, reminders: false, digest: true, week: true })).then((p) => {
      setOn(p.shares); setMeet(p.meetings); setBriefs(p.briefs); setOwn(p.async); setReply(p.replies); setRemind(p.reminders); setDigest(p.digest); setWeek(p.week);
      setOff(p.weeklyOff ?? []); setMyTeams(p.weeklyTeams !== false); setMine(p.weeklyMe !== false);
    });
  }, []);
  async function save() {
    try { await setEmailOptOut(!on); await setMeetingEmails(meet); await setBriefEmails(briefs); await setAsyncEmails(own); await setEmailReplies(reply); await setReminders(remind); await setDigestEmails(digest); await setMyWeekly({ on: week, off, teams: myTeams, me: mine }); toast('Email preferences saved.'); onClose(); }
    catch (e) { toast(e.message); }
  }
  async function calendarOff() {
    if (!(await confirmAction({ title: 'Turn off your calendar link?', body: 'Your sessions stop updating on every calendar that uses it. You can add it again from any rhythm you are in.', action: 'Turn it off' }))) return;
    try { await resetCalendarLinks(); setCal(false); toast('Your calendar link is off.'); } catch (e) { toast(e.message); }
  }
  return (
    <Modal title="Email preferences" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={on === null || meet === null || briefs === null || own === null || reply === null || remind === null || digest === null || week === null}>Save</button></>}>
      <Switch on={on} set={setOn} title="Things people share with me">
        Stories, recognition, and awards someone emails you, and the weekly practice prompt.
      </Switch>
      <Switch on={meet} set={setMeet} title="Sessions I'm in">
        From the rhythms you're in: invites, RSVPs, check-ins, status requests, what you own after a session, and recaps.
      </Switch>
      <Switch on={!!meet && !!briefs} set={setBriefs} disabled={!meet} title="Miles's brief">
        The day before each session: what's due, what's at risk, the top issues, and your own items. Needs Sessions I'm in.
      </Switch>
      <Switch on={own} set={setOwn} title="Sessions to answer">
        A session opened for answers on your own time, with your own rocks, action items, and issues in it, and a reminder before it closes.
      </Switch>
      <Switch on={reply} set={setReply} title="Answer by replying">
        Reply to a session's email and Miles saves what you said: answers, RSVPs, {org?.execute_enabled ? 'your rock codes and numbers, ' : ''}changes to your items. Then it emails you what it changed, each with an Undo link.
      </Switch>
      <Switch on={digest} set={setDigest} title="Items I follow">
        When you follow an item, a record, a theme, or a behavior (the bell), you get one email each morning with what happened on them: new comments and proposals, grouped by record. Nothing is sent on a day with nothing new. Mentions and replies reach your Inbox at once.
      </Switch>
      <Switch on={week} set={setWeek} title="Weekly email">
        A brief with the organization's news, your teams, and what's waiting on you. A copy goes to your portal Inbox.
      </Switch>
      {/* What the email covers belongs to the switch above; off keeps the choices for next time. */}
      <div className="weeklyprefs" role="group" aria-label="Weekly email">
        {week && (
          <>
            <p className="sublabel">Topics</p>
            <div className="weeklychecks">
              {/* No themes without Execute; the saved choice stays as it is. */}
              {PREF_TOPICS.filter(([k]) => k !== 'themes' || org?.execute_enabled).map(([k, name]) => (
                <CheckOption key={k} on={!off.includes(k)} set={(v) => setOff((o) => (v ? o.filter((x) => x !== k) : [...o, k]))}>{k === 'themes' ? word(org, 'theme', true) : k === 'behavior' ? `${org?.behavior_label || 'Behavior'} of the week` : name}</CheckOption>
              ))}
            </div>
            <p className="sublabel">What it covers</p>
          </>
        )}
        <div className="weeklychecks">
          <CheckOption on disabled set={() => {}}>The whole organization</CheckOption>
          {week && <CheckOption on={myTeams} set={setMyTeams}>My teams</CheckOption>}
          {week && <CheckOption on={mine} set={setMine}>Just me</CheckOption>}
        </div>
        {week === false && <p className="meta">The copy still goes to your portal Inbox.</p>}
      </div>
      <Switch on={remind} set={setRemind} title="Reminders about my items">
        Off unless you turn it on. An email the day before something of yours is due, the day after it's overdue{org?.execute_enabled ? ', and on Fridays for any rock codes or measure numbers still to enter' : ''}. Reply to it to make the changes.
      </Switch>
      {cal && <p className="meta">Your sessions are on your own calendar, from a private link. <button type="button" className="xlink" onClick={calendarOff}>Turn the link off</button></p>}
      <p className="meta">
        Off stops that group. Emails about your account, such as a password reset, still
        arrive, and so do plan and billing notices if you are the culture champion.
      </p>
    </Modal>
  );
}

const PLAN_SHORT = { free: 'Free tier', small: 'Up to 9 people', unlimited: 'Unlimited' };
