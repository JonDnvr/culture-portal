import React, { useState, useEffect } from 'react';
import { Icon } from '../components/icons.jsx';
import {
  createSystemCategory, listMembers,
  createUser, updateUserRole, removeUser, resetUserPassword,
  createOrganization, listAllOrganizations, getAiUsage,
  updateOrganization, setWeeklyBehavior, setRecentWindow, setPulseCount,
  createValue, updateValue, deleteValue,
  getBilling,
  sendWelcomeEmail, unconfirmedMembers,
  listBillingEvents, listAccessRequests, approveRequest, declineRequest,
  setAutoAdvance,
  createTeam, addToTeam, removeFromTeam, saveAwardType, setOrgLogo, billingToday, setBotwCadence, setMemberActive, getPlatformPricing, setPlatformPricing, getCampaignCounts, getCampaignList,
  getPulseStatus, setPulseClosePct, closePulseRound, syncPeople, getAllBundlePricing, setBundlePricing, getMilesAllowances, setMilesAllowance
} from '../lib/api.js';
import { agreeToSeats } from '../lib/seats.js';
import { BUNDLES } from '../../supabase/functions/_shared/bundles.js';
import { planName } from './Bundles.jsx';
import { ChampionBilling, SuperBilling } from './Billing.jsx';
import { mailingCsv } from '../lib/campaign.js';
import { ClearExamplesButton } from '../components/examples.jsx';
import { isDraftText } from '../lib/drafts.js';
import { accessState, STATUS_LABEL, STATUS_TONE, longDate } from '../lib/billing.js';
import { pad, N, Tag, Modal, Avatar, findPerson, useToast, confirmAction, OrgMark, PasswordInput, Switch, CheckOption } from '../components/ui.jsx';
import { Crest, GoldStar } from '../components/badges.jsx';
import { recentPeriods, cadenceOf, UNIT } from '../lib/gamify.js';
import { termFor } from '../lib/term.js';
import { DEFAULT_LABELS } from '../components/items.jsx';
import { fmtDay } from '../lib/dates.js';
import { ValueForm, Packages } from '../components/lazy.jsx';
import { Rotation } from '../components/Rotation.jsx';
import { PreviewMine } from './Weekly.jsx';
import { weeklyConfig, nextSend, EVERY } from '../../supabase/functions/_shared/weekly.js';
import { WEEKDAYS } from '../lib/rhythm.js';
import { weeklyPreview, weeklyChangeLoses, lookForRecommendations } from '../lib/api.js';

/** Miles's recommendations (R11.11): on or off, when Miles last looked, and a look now. */
function RecommendSetting({ ctx, toast }) {
  const { org, refreshOrgs } = ctx;
  const [busy, setBusy] = useState(false);
  async function set(v) {
    try { await updateOrganization(org.id, { recommend_enabled: v }); toast(v ? "Miles's recommendations are on." : "Miles's recommendations are off."); await refreshOrgs(); }
    catch (err) { toast(err.message); }
  }
  async function look() {
    setBusy(true);
    try { const r = await lookForRecommendations(org.id); toast(r.error ?? r.result); await refreshOrgs(); }
    catch (err) { toast(err.message); } finally { setBusy(false); }
  }
  return (
    <div className="panel">
      <label className="fl">Miles's recommendations</label>
      <Switch on={!!org.recommend_enabled} title="Let Miles look once a week" set={set}>
        Miles looks over the last 90 days for patterns that a change to a behavior, ritual or system could fix, and raises a proposal for you to adopt or turn down. Miles never looks at anything private, drafts, one-to-ones, private teams or anyone's own survey answers.
      </Switch>
      {org.recommend_last_at && <p className="meta">Last looked {fmtDay(org.recommend_last_at)}. {org.recommend_last_result}</p>}
      {org.recommend_enabled && (
        <div className="btnrow">
          <button type="button" className="btn ghost small" disabled={busy} onClick={look}>{busy ? 'Looking…' : 'Look now'}</button>
          <button type="button" className="btn ghost small" onClick={() => ctx.openRecord('recommend', org.id)}>See recommendations</button>
        </div>
      )}
    </div>
  );
}

/** The weekly email (R11.10): on or off, when and how often, and what's coming. */
function WeeklySetting({ ctx, toast }) {
  const { org, refreshOrgs } = ctx;
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const cfg = weeklyConfig(org);
  const now = new Date().toLocaleString('sv-SE', { timeZone: 'America/Denver' }).slice(0, 16).replace(' ', 'T');
  const next = cfg.enabled ? nextSend(cfg, now) : null;
  const save = async (fields, said) => {
    try {
      // Say so before a change throws away a draft somebody has worked on.
      const lost = await weeklyChangeLoses(org.id, fields);
      if (lost?.length) {
        const names = [...new Set(lost.flatMap((l) => l.names))];
        const day = new Date(`${lost[0].on_date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
        const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} have` : `${names[0]} has`;
        const ok = await confirmAction({ title: 'Remove the draft?', body: `${who} already changed ${day}'s draft. This removes it.`, action: fields.weekly_enabled === false ? 'Turn it off' : 'Change it' });
        if (!ok) return;
      }
      await updateOrganization(org.id, fields); toast(said); await refreshOrgs();
    } catch (err) { toast(err.message); }
  };
  async function test() {
    setBusy(true);
    try { const r = await weeklyPreview(org.id, true); toast(r.sent ? `A test went to ${r.to}.${r.plain ? " Miles couldn't write it, so it is in plain words." : ''}` : "There's no real news yet, so there is nothing to send."); }
    catch (err) { toast(err.message); } finally { setBusy(false); }
  }
  const at = (v) => new Date(`2000-01-01T${v}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <div className="panel">
      <label className="fl">Weekly email</label>
      <Switch on={cfg.enabled} title="Send the weekly email" set={(v) => save({ weekly_enabled: v }, v ? 'The weekly email is on.' : 'The weekly email is off.')}>
        A short brief of the organization's news, each person's teams and what's waiting on them. It has its own switch: rhythm emails don't need to be on.
      </Switch>
      <div className="weeklywhen">
        <label className="fl">Day
          <select className="field" value={cfg.day} onChange={(e) => save({ weekly_day: Number(e.target.value) }, 'Day saved.')}>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}
          </select>
        </label>
        <label className="fl">Time (Mountain)
          <select className="field" value={cfg.time} onChange={(e) => save({ weekly_time: e.target.value }, `It goes at ${at(e.target.value)} Mountain time.`)}>
            {Array.from({ length: 37 }, (_, i) => 4 * 60 + i * 30).map((m) => {
              const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
              return <option key={v} value={v}>{at(v)}</option>;
            })}
          </select>
        </label>
        <label className="fl">How often
          <select className="field" value={cfg.every} onChange={(e) => save({ weekly_every: e.target.value }, 'Saved.')}>
            {EVERY.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
        </label>
      </div>
      <p className="meta">
        {next ? <>Next: <b>{new Date(`${next}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</b> at {at(cfg.time)} Mountain. </> : ''}
        It is drafted on the last working day before, and the champion and each team's DRI are told. Monthly is the first such day of the month.
      </p>
      <div className="btnrow">
        <button type="button" className="btn ghost small" onClick={() => setPreview(true)}>Preview mine</button>
        <button type="button" className="btn ghost small" disabled={busy} onClick={test}>Send me a test</button>
        {cfg.enabled && <button type="button" className="btn ghost small" onClick={() => ctx.openRecord('weeklydesk', org.id)}>See what's planned</button>}
      </div>
      {preview && <PreviewMine ctx={ctx} onClose={() => setPreview(false)} />}
    </div>
  );
}


const NEW_TEAM = '__new__';

/**
 * One dropdown for choosing, creating and moving: pick a team, or pick
 * "Create a new team" and name it on the spot.
 */
function TeamSelect({ teams, value, onChange, onCreate, id, placeholder = 'No team' }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  if (naming) {
    return (
      <span className="teamnew">
        <input type="text" id={id} autoFocus placeholder="New team name" value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={async (e) => {
            if (e.key === 'Escape') { setNaming(false); setName(''); }
            if (e.key === 'Enter' && name.trim()) { await onCreate(name.trim()); setNaming(false); setName(''); }
          }} />
        <button className="btn small" type="button" disabled={!name.trim()}
          onClick={async () => { await onCreate(name.trim()); setNaming(false); setName(''); }}>Add</button>
        <button className="btn ghost small" type="button" onClick={() => { setNaming(false); setName(''); }}>Cancel</button>
      </span>
    );
  }
  return (
    <select className="field inline" id={id} value={value ?? ''} aria-label="Team"
      onChange={(e) => (e.target.value === NEW_TEAM ? setNaming(true) : onChange(e.target.value || null))}>
      <option value="">{placeholder}</option>
      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      <option value={NEW_TEAM}>+ Create a new team…</option>
    </select>
  );
}


const ROLES = [
  { id: 'member', label: 'Member', can: 'Reads everything, posts recognition and stories, answers the survey' },
  { id: 'leader', label: 'Leader', can: 'The above, plus makes awards, sees Survey, creates themes, initiatives and measures, and closes periods' },
  { id: 'admin', label: 'Admin', can: 'The above, plus edits content and manages people. Several people can hold this.' },
  { id: 'champion', label: 'Culture champion', can: 'Admin rights (everything a leader can do, and more), plus manages subscription, and the one seat that keeps working if the subscription lapses. Only one person holds it.' }
];

export default function Admin({ ctx }) {
  const { org, isSuper, behaviors, systems, values, teams, activity, awardTypes, term,
    reload, openBehavior, refreshOrgs, switchOrg } = ctx;
  const [members, setMembers] = useState([]);
  const [name, setName] = useState('');
  const [modal, setModal] = useState(null);
  const [allOrgs, setAllOrgs] = useState([]);
  const [billing, setBilling] = useState(null);
  const toast = useToast();

  const [billingEvents, setBillingEvents] = useState([]);
  const loadBilling = () => {
    getBilling(org.id).then(setBilling).catch(() => setBilling(null));
    listBillingEvents(org.id).then(setBillingEvents).catch(() => setBillingEvents([]));
  };
  useEffect(() => { loadBilling(); }, [org.id]);


  const [requests, setRequests] = useState([]);

  const [unconfirmed, setUnconfirmed] = useState(() => new Set());
  const loadMembers = () => {
    listMembers(org.id).then(setMembers).catch((e) => toast(e.message));
    unconfirmedMembers(org.id).then((ids) => setUnconfirmed(new Set(ids))).catch(() => setUnconfirmed(new Set()));
    listAccessRequests(org.id).then(setRequests).catch(() => setRequests([]));
  };
  useEffect(() => { loadMembers(); }, [org.id]);
  useEffect(() => {
    if (isSuper) listAllOrganizations().then(setAllOrgs).catch(() => setAllOrgs([]));
  }, [isSuper, org.id]);

  async function addCategory() {
    if (!name.trim()) return toast('Name the system first.');
    try {
      await createSystemCategory(org.id, name.trim(), systems.length + 1);
      setName(''); toast('Category added.'); reload();
    } catch (e) { toast(e.message); }
  }

  // A person's teams: add to one (they're told on their name badge), or take them off.
  async function addTeam(userId, teamId, who) {
    try {
      await addToTeam(org.id, teamId, userId);
      toast(`${who} is on ${teams.find((t) => t.id === teamId)?.name ?? 'the team'} now.`);
      await ctx.refreshTeams();
    } catch (e) { toast(e.message); }
  }

  async function dropTeam(row, who) {
    try {
      await removeFromTeam(row);
      toast(`${who} is off ${teams.find((t) => t.id === row.team_id)?.name ?? 'the team'}.`);
      await ctx.refreshTeams();
    } catch (e) { toast(e.message); }
  }

  async function newTeamFor(userId, name, who) {
    try {
      const t = await createTeam(org.id, name, { join: false });
      await addToTeam(org.id, t.id, userId);
      toast(`${name} started, with ${who} on it.`);
      await ctx.refreshTeams();
    } catch (e) { toast(e.message); }
  }


  // Everything a person has received, newest first: recognition (picked from
  // the list, or older ones that typed their name) and the awards that
  // landed on their wall, including team awards given while they were on it.
  const received = (m) => [
    ...(activity?.recognitions ?? [])
      .filter((r) => (r.recipient_user_id ? r.recipient_user_id === m.user_id : r.recipient === m.display_name))
      .map((r) => ({ kind: 'recognition', id: r.id, at: r.created_at, r })),
    ...(ctx.grants ?? [])
      .filter((g) => (g.recipients ?? []).includes(m.user_id) || g.recipient_user_id === m.user_id)
      .map((g) => ({ kind: 'award', id: g.id, at: g.granted_at, g }))
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));

  async function changeRole(userId, role) {
    try { await updateUserRole(userId, role); toast('Role updated.'); loadMembers(); }
    catch (e) { toast(e.message); }
  }

  async function drop(userId, who) {
    if (!(await confirmAction({ title: `Remove ${who}?`, body: 'They lose access to this portal. Their stories and recognition stay in the record, and open work they owned has no owner. They keep their sign-in, which also works for the surveys.', action: 'Remove' }))) return;
    try { await removeUser(userId, ctx.org.id); toast('Person removed.'); loadMembers(); }
    catch (e) { toast(e.message); }
  }

  const usage = (s) => behaviors.filter((b) => b.placements.some((p) => p.systemId === s.id)).length;

  // A super user starts on their own tab, since that is why they switched in.
  // A banner's "Plan and billing" button lands on that tab.
  const [tab, setTab] = useState(() => {
    const hint = window.__cpAdminTab; window.__cpAdminTab = null;
    return hint ?? (isSuper ? 'super' : 'about');
  });

  return (
    <>
      <div className="dateline">{isSuper ? 'Super user, all organizations' : `Culture champion, ${org.name}`}</div>
      <h1 className="pagetitle">Admin</h1>
      <p className="lede">About us, people, the plan and settings for {org.name}. {term.Many} and rituals are managed from Practice.</p>

      <AdminTabs tab={tab} setTab={setTab} orgName={org.name} isSuper={isSuper} />

      {isSuper && tab === 'super' && (
        <SuperAdmin ctx={ctx} billing={billing} billingEvents={billingEvents} allOrgs={allOrgs}
          reloadBilling={loadBilling} toast={toast} />
      )}
      {isSuper && tab === 'super' && <CampaignSources />}
      {isSuper && tab === 'super' && <TipsList />}

      {tab === 'billing' && (billing
        ? <ChampionBilling ctx={ctx} billing={billing} events={billingEvents} reload={loadBilling} toast={toast} />
        : <div className="empty">Loading the plan…</div>)}
      {tab === 'packages' && <Packages ctx={ctx} />}

      {tab === 'about' && (
      <>
      {/* First on the tab, so it is found while there is anything to clear. */}
      {org.has_example_content && (
        <section>
          <div className="sectionhead">
            <h2>Example content</h2>
            <span className="note"><ClearExamplesButton ctx={ctx} /></span>
          </div>
          <div className="notice">
            This portal still has example content: values, {term.many}, the systems they are built
            into, a ritual, sessions (ritual and system runs), recognition, a story, and a Value
            award given to an example team. Editing one makes it yours and removes its Example tag.
            Clear example content deletes every example that is left, in one step.
          </div>
        </section>
      )}
      <section>
        <div className="sectionhead"><h2>Look</h2><span className="note">How {org.name} appears in the portal</span></div>
        <div className="settinggrid two">
          <LogoPanel org={org} toast={toast} refreshOrgs={refreshOrgs} />

          <div className="panel">
            <label className="fl" htmlFor="accent">Highlight color</label>
            <AccentPicker org={org} toast={toast} refreshOrgs={refreshOrgs} />
            <p className="meta">Pick it or type a hex value. Applies everywhere immediately.</p>
          </div>
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Purpose and identity</h2>
          <span className="note"><button className="btn ghost small" onClick={() => setModal({ kind: 'purpose' })}><Icon name="pencil" size={14} /> Edit</button></span>
        </div>
        <div className="rowlist">
          <div className="row"><div><div className="t">Name</div><div className="s">{org.name}{org.subtitle ? ` / ${org.subtitle}` : ''}</div></div></div>
          <div className="row"><div><div className="t">Shared purpose/mission</div><div className="s">{org.mission || 'Not written yet'}</div></div></div>
          <div className="row"><div><div className="t">Vision/Where we are going</div><div className="s">{org.vision || 'Not written yet'}</div></div></div>
          <div className="row"><div><div className="t">Creed</div><div className="s">{org.creed || 'Not written yet'}</div></div></div>
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Values</h2>
          <span className="note"><button type="button" className="capadd" onClick={() => setModal({ kind: 'value' })}>+ Value</button></span>
        </div>
        <div className="rowlist">
          {values.map((v) => {
            const carried = behaviors.filter((b) => b.values.some((x) => x.id === v.id)).length;
            return (
              <div key={v.id} className="row">
                <div>
                  <div className="t">{v.name}</div>
                  <div className="s">{v.description}</div>
                </div>
                <div className="rowactions">
                  <span className={carried ? 'tag' : 'tag warn'}>{term.count(carried)}</span>
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'value', v })}><Icon name="pencil" size={14} /> Edit</button>
                  <button className="btn ghost small" onClick={async () => {
                    if (!(await confirmAction({ title: `Delete the value "${v.name}"?`, body: `${term.Many} keep their other values. This cannot be undone.` }))) return;
                    try { await deleteValue(v.id); toast('Value deleted.'); reload(); } catch (e) { toast(e.message); }
                  }}>Delete</button>
                </div>
              </div>
            );
          })}
          {!values.length && <div className="row"><div className="s">No values yet. + Value adds the first; every {term.one} then says which it carries.</div></div>}
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Awards</h2>
          <span className="note"><button type="button" className="capadd" onClick={() => setModal({ kind: 'award' })}>+ Award</button></span>
        </div>
        <p className="meta" style={{ marginTop: -6, marginBottom: 12 }}>
          Named awards a leader gives a person or a team for living one or more Values. Keep them
          rare: the limit per leader is what stops a crest turning into a large gold star.
        </p>
        <div className="rowlist">
          {awardTypes.map((a) => {
            const names = a.valueIds.map((id) => values.find((v) => v.id === id)?.name).filter(Boolean);
            return (
              <div key={a.id} className="row">
                <div className="who2">
                  <Crest height={38} pips={Math.max(1, names.length)} />
                  <div>
                    <div className="t">{a.name}{a.active === false ? ' (archived)' : ''}</div>
                    <div className="s">
                      {names.join(' · ')} · {a.grantable_to === 'both' ? 'person or team' : a.grantable_to === 'team' ? 'teams' : 'people'}
                      {a.grant_cap ? ` · ${a.grant_cap} per leader per ${a.cap_period}` : ' · no limit'}
                    </div>
                  </div>
                </div>
                <div className="rowactions">
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'award', a })}><Icon name="pencil" size={14} /> Edit</button>
                </div>
              </div>
            );
          })}
          {!awardTypes.length && <div className="row"><div className="s">No awards yet. + Award sets one up; leaders then give it from Awards.</div></div>}
        </div>
      </section>

      </>
      )}

      {tab === 'rotation' && (
      <>
      {/* Which behavior is featured now and how it moves on, above the order it moves through. */}
      <section>
        <div className="sectionhead">
          <h2>Featured {term.one} (behavior of the week)</h2>
          <span className="note">Shown on Home and in Practice</span>
        </div>
        <div className="panel" style={{ maxWidth: 560 }}>
          <label className="fl" htmlFor="weekSel">Currently practising</label>
          <select id="weekSel" className="field" value={org.weekly_behavior_id ?? ''}
            onChange={async (e) => {
              try {
                await setWeeklyBehavior(org.id, e.target.value || null);
                toast(`${term.One} of the week set.`);
                await refreshOrgs(); reload();
              } catch (err) { toast(err.message); }
            }}>
            <option value="">None selected</option>
            {behaviors.map((b) => <option key={b.id} value={b.id}>{pad(b.number)}. {b.title}</option>)}
          </select>
          <Switch on={!!org.auto_advance} title="Advance automatically" set={async (v) => {
                try {
                  await setAutoAdvance(org.id, v);
                  toast(v
                    ? 'It will now move on by itself each week.'
                    : 'Back to setting it by hand.');
                  await refreshOrgs(); reload();
                } catch (err) { toast(err.message); }
              }}>
            Moves to the next one in rotation order.
          </Switch>
          <BotwCadence org={org} toast={toast} refreshOrgs={refreshOrgs} reload={reload} />
          <p className="meta" style={{ marginTop: 8 }}>
            {org.auto_advance
              ? `It moves to the next ${term.one} in the rotation ${cadenceLine(org)}. Setting one by hand restarts the clock.`
              : `Set it by hand ${cadenceLine(org)}.`}{' '}
            Streaks and badges count in the same unit.
          </p>
          {staleWeek(org) && (
            <div className="notice flagnotice" style={{ marginTop: 10 }}>
              This was last changed {staleWeek(org)} days ago. The rotation has stalled.
            </div>
          )}
        </div>
      </section>
      <Rotation ctx={ctx} />
      </>
      )}

      {tab === 'people' && (
      <>
      <PlanSummary ctx={ctx} billing={billing} onOpen={() => { setTab('billing'); window.scrollTo(0, 0); }} />

      {requests.length > 0 && (
        <section>
          <div className="sectionhead">
            <h2>Tentative members</h2>
            <span className="note">Requests ({requests.length})</span>
          </div>
          <div className="rowlist">
            {requests.map((r) => (
              <div key={r.id} className="row">
                <div>
                  <div className="t">{r.name}</div>
                  <div className="s">
                    {r.email} / asked {fmtDay(r.at)}
                    {r.note ? ` / ${r.note}` : ''}
                  </div>
                </div>
                <div className="rowactions">
                  <select className="field inline" defaultValue="member" id={`role-${r.id}`}>
                    {ROLES.filter((x) => x.id !== 'champion').map((x) => (
                      <option key={x.id} value={x.id}>{x.label}</option>
                    ))}
                  </select>
                  <button className="btn small" onClick={async () => {
                    const role = document.getElementById(`role-${r.id}`)?.value ?? 'member';
                    try {
                      if (!(await agreeToSeats(ctx.org.id, 1))) return;
                      const res = await approveRequest(r.id, role);
                      syncPeople(ctx.org.id);
                      const w = res?.welcome;
                      toast(!w || w.sent
                        ? `${r.name} is active, and the welcome email is on its way.`
                        : `${r.name} is active, but the welcome email did not go out: ${w.reason}`, w && !w.sent ? 9000 : 3500);
                      loadMembers();
                    } catch (e) { toast(e.message); }
                  }}>Make active</button>
                  <button className="btn ghost small" onClick={async () => {
                    if (!(await confirmAction({ title: `Decline ${r.name}?`, body: 'Their request is removed.', action: 'Decline' }))) return;
                    try { await declineRequest(r.id); toast('Request declined.'); loadMembers(); }
                    catch (e) { toast(e.message); }
                  }}>Decline</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="sectionhead">
          <h2>People</h2>
          <span className="note">
            <button type="button" className="capadd" onClick={() => setModal({ kind: 'invite' })}>+ Person</button>
          </span>
        </div>
        <div className="rowlist">
          {members.map((m) => (
            <div key={m.id} className={m.inactive ? 'row inactiverow' : 'row'}>
              <div className="who2">
                <Avatar person={m} name={m.display_name} size={30} />
                <div>
                  <div className="t">{m.display_name}{m.inactive && <> <Tag type="warn">Inactive</Tag></>}{unconfirmed.has(m.user_id) && <> <Tag type="warn">Invited, not confirmed yet</Tag></>}</div>
                  <div className="s">{m.email}{m.inactive ? ' / over the plan\'s seat limit' : ''}</div>
                </div>
              </div>
              <div className="rowactions">
                {m.inactive && (
                  <button className="btn small" onClick={async () => {
                    try { if (!(await agreeToSeats(ctx.org.id, 1))) return; await setMemberActive(m.user_id, true, org.id); toast(`${m.display_name} is active again.`); loadMembers(); loadBilling(); }
                    catch (e) { toast(e.message); }
                  }}>Reactivate</button>
                )}
                <span className="teamchips">
                  {(ctx.teamMembers ?? []).filter((r) => r.user_id === m.user_id && !r.left_on && teams.some((t) => t.id === r.team_id)).map((r) => (
                    <span key={r.id} className="teamchip">
                      {teams.find((t) => t.id === r.team_id).name}
                      <button type="button" aria-label={`Take ${m.display_name} off ${teams.find((t) => t.id === r.team_id).name}`}
                        onClick={() => dropTeam(r, m.display_name)}>×</button>
                    </span>
                  ))}
                  <TeamSelect teams={teams.filter((t) => !(ctx.teamMembers ?? []).some((r) => r.user_id === m.user_id && r.team_id === t.id && !r.left_on))}
                    value="" id={`team-${m.user_id}`} placeholder="Add to a team…"
                    onChange={(teamId) => teamId && addTeam(m.user_id, teamId, m.display_name)}
                    onCreate={(name) => newTeamFor(m.user_id, name, m.display_name)} />
                </span>
                <button className="linkn" title="Recognition and awards received"
                  onClick={() => setModal({ kind: 'received', m })}>
                  <GoldStar size={14} /> {received(m).filter((x) => x.kind === 'recognition').length}
                  {received(m).some((x) => x.kind === 'award') && (
                    <> <Crest height={15} pips={1} /> {received(m).filter((x) => x.kind === 'award').length}</>
                  )}
                </button>
                <select className="field inline" value={m.role} onChange={(e) => changeRole(m.user_id, e.target.value)}>
                  {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  {m.role === 'owner' && <option value="owner">Super user</option>}
                </select>
                <button className="btn ghost small" onClick={async () => {
                  const invite = unconfirmed.has(m.user_id);
                  if (!(await confirmAction({ title: `Send ${m.display_name} the ${invite ? 'invitation' : 'welcome email'} now?`, body: invite ? 'It has a link to confirm their email and choose a password.' : 'It has a link to the portal.', action: 'Send', danger: false }))) return;
                  try {
                    const res = await sendWelcomeEmail(m.user_id);
                    const w = res?.welcome;
                    toast(w?.sent
                      ? `${invite ? 'Invitation' : 'Welcome email'} sent to ${m.email}.`
                      : `The ${invite ? 'invitation' : 'welcome email'} did not go out: ${w?.reason ?? 'unknown reason'}`, w?.sent ? 3500 : 9000);
                    loadMembers();
                  } catch (e) { toast(e.message, 9000); }
                }}>{unconfirmed.has(m.user_id) ? 'Resend invitation' : 'Send welcome'}</button>
                {!unconfirmed.has(m.user_id) && <button className="btn ghost small" onClick={() => setModal({ kind: 'password', m })}>Password</button>}
                <button className="btn ghost small" onClick={() => drop(m.user_id, m.display_name)}>Remove</button>
              </div>
            </div>
          ))}
          {!members.length && <div className="row"><div className="s">Nobody here yet.</div></div>}
        </div>
        <div className="notice">
          A person belongs to one organization and sees only its data. Roles are assigned here, never
          chosen by the person holding them. {isSuper ? 'Only you can assign the super user role.' : 'Only the super user can assign the super user role.'}
        </div>
      </section>

      <section>
        <div className="sectionhead"><h2>What each role can do</h2></div>
        <div className="rowlist">
          {ROLES.map((r) => (
            <div key={r.id} className="row">
              <div><div className="t">{r.label}</div><div className="s">{r.can}</div></div>
              <span className="tag">{members.filter((m) => m.role === r.id).length}</span>
            </div>
          ))}
        </div>
      </section>
      </>
      )}

      {tab === 'settings' && (
      <>
      <section>
        <div className="sectionhead">
          <h2>Settings</h2>
          <span className="note">Applies to everyone in {org.name}</span>
        </div>
        <div className="settinggrid">
          <div className="panel">
            <label className="fl" htmlFor="recentSel">What counts as recent</label>
            <select id="recentSel" className="field" value={org.recent_days ?? 45}
              onChange={async (e) => {
                try { await setRecentWindow(org.id, Number(e.target.value)); toast('Recent window set.'); await refreshOrgs(); reload(); }
                catch (err) { toast(err.message); }
              }}>
              {[14, 30, 45, 60, 90, 180, 275, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </select>
            <p className="meta">
              Used on {term.one} pages and in Survey. Badges count in the refresh cadence, so this
              reads as the last {recentPeriods(org)} {UNIT[cadenceOf(org).kind][recentPeriods(org) === 1 ? 'one' : 'many']} there.
            </p>
          </div>

          <div className="panel">
            <label className="fl">Daily digest</label>
            <Switch on={!!org.digest_enabled} title="Send the daily digest" set={async (v) => {
                  try {
                    await updateOrganization(org.id, { digest_enabled: v });
                    toast(v ? 'The daily digest is on. It starts with what happens from now.' : 'The daily digest is off.');
                    await refreshOrgs();
                  } catch (err) { toast(err.message); }
                }}>
              One morning email to each person about what is new on the things they follow.
            </Switch>
            <p className="meta">
              People can turn it off for themselves in their email preferences.
              {org.rhythm_emails_enabled ? '' : ' It only goes out once Rhythm emails are on for this organization; Horizon Line turns them on.'}
            </p>
          </div>

          <WeeklySetting ctx={ctx} toast={toast} />
          <RecommendSetting ctx={ctx} toast={toast} />
          <TermSetting ctx={ctx} toast={toast} />
          <ItemNames ctx={ctx} toast={toast} />

          <div className="panel">
            <label className="fl">6C tags</label>
            <Switch on={org.show_categories !== false} title="Show 6C tags" set={async (v) => {
                  const on = v;
                  try {
                    await updateOrganization(org.id, { show_categories: on });
                    toast(on ? 'Category tags are on.' : 'Category tags are off.');
                    await refreshOrgs();
                  } catch (err) { toast(err.message); }
                }}>
              Character, Connection, Craft, Cause, Change and Cheer on {term.many}.
            </Switch>
            <p className="meta">
              On, the home page explains the six categories.
              Off, the tags and category filters are hidden. {term.Many} keep their categories either way.
            </p>
          </div>

          <div className="panel">
            <label className="fl" htmlFor="pulseSel">Quick survey per sign-in</label>
            <select id="pulseSel" className="field" value={org.pulse_per_signin ?? 2}
              onChange={async (e) => {
                try { await setPulseCount(org.id, Number(e.target.value)); toast('Survey size set.'); await refreshOrgs(); reload(); }
                catch (err) { toast(err.message); }
              }}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{term.count(n)}</option>)}
            </select>
            <p className="meta">How many {term.many} a person is asked to rate when they sign in.</p>
          </div>

          <PulseRounds ctx={ctx} toast={toast} />

          {org.rhythms_enabled && (
            <div className="panel">
              <label className="fl" htmlFor="rhTime">Meeting emails go out at</label>
              <select id="rhTime" className="field" value={String(org.rhythm_email_time ?? '07:30').slice(0, 5)}
                onChange={async (e) => {
                  try { await updateOrganization(org.id, { rhythm_email_time: e.target.value }); toast(`Meeting emails go out at ${e.target.value} Mountain time.`); await refreshOrgs(); }
                  catch (err) { toast(err.message); }
                }}>
                {Array.from({ length: 37 }, (_, i) => 4 * 60 + i * 30).map((m) => {
                  const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
                  return <option key={v} value={v}>{new Date(`2000-01-01T${v}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</option>;
                })}
              </select>
              <p className="meta">
                Mountain time. Once a day at this time, each rhythm emails the Before and After rituals due that day, one email per person
                holding all of them. An After set to 0 days goes when its session is saved.
                {org.rhythm_emails_enabled ? '' : ' Rhythm emails are off for this organization; Horizon Line turns them on.'}
              </p>
            </div>
          )}

        </div>
      </section>

      </>
      )}


      <AdminTabs tab={tab} setTab={setTab} orgName={org.name} isSuper={isSuper} foot />

      {modal?.kind === 'invite' && (
        <AddPerson ctx={ctx} onClose={() => setModal(null)} toast={toast}
          onDone={() => { setModal(null); loadMembers(); reload(); }} />
      )}
      {modal?.kind === 'received' && (
        <ReceivedList ctx={ctx} member={modal.m} rows={received(modal.m)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'award' && (
        <AwardTypeForm award={modal.a} values={values} onClose={() => setModal(null)} toast={toast}
          onSave={async (fields) => {
            await saveAwardType(org.id, { ...fields, id: modal.a?.id });
            toast(modal.a ? 'Award updated.' : 'Award created.');
            setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'password' && (
        <SetPassword member={modal.m} onClose={() => setModal(null)} toast={toast} />
      )}
      {modal?.kind === 'purpose' && (
        <PurposeForm org={org} onClose={() => setModal(null)} toast={toast}
          onDone={async () => { setModal(null); await refreshOrgs(); reload(); }} />
      )}
      {modal?.kind === 'value' && (
        <ValueForm value={modal.v} term={term} keepable={isDraftText(org, modal.v)} onClose={() => setModal(null)} toast={toast}
          onSave={async (fields) => {
            if (modal.v) await updateValue(modal.v.id, fields);
            else await createValue(org.id, fields);
            toast(modal.v ? 'Value updated.' : 'Value added.');
            setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'org' && (
        <NewOrganization onClose={() => setModal(null)} toast={toast}
          onDone={async () => { setModal(null); await refreshOrgs(); listAllOrganizations().then(setAllOrgs); }} />
      )}
    </>
  );
}

/** The same switch at the head and the foot, so a long page does not send you back up. */
function AdminTabs({ tab, setTab, orgName, foot, isSuper }) {
  const go = (t) => { setTab(t); window.scrollTo(0, 0); };
  return (
    <div className={foot ? 'tabs foot' : 'tabs admintabs'}>
      {isSuper && <button className="tab" aria-pressed={tab === 'super'} onClick={() => go('super')}>Super admin</button>}
      <button className="tab" aria-pressed={tab === 'about'} onClick={() => go('about')}>About Us</button>
      <button className="tab" aria-pressed={tab === 'rotation'} onClick={() => go('rotation')}>Rotation</button>
      <button className="tab" aria-pressed={tab === 'people'} onClick={() => go('people')}>People</button>
      <button className="tab" aria-pressed={tab === 'billing'} onClick={() => go('billing')}>Plan and billing</button>
      <button className="tab" aria-pressed={tab === 'packages'} onClick={() => go('packages')}>Packages</button>
      <button className="tab" aria-pressed={tab === 'settings'} onClick={() => go('settings')}>Settings</button>
    </div>
  );
}

/**
 * Everything that is the super user's job, in one place: what this
 * organization is charged, whether it has paid, and the other organizations.
 */
/** What Miles has cost each organization this month, against its allowance. */
function useMilesSpend(allOrgs) {
  const [spend, setSpend] = useState({});
  useEffect(() => {
    if (!allOrgs?.length) return;
    Promise.all(allOrgs.map((o) => getAiUsage(o.id).then((u) => [o.id, u]).catch(() => [o.id, null])))
      .then((xs) => setSpend(Object.fromEntries(xs)));
  }, [allOrgs]);
  return spend;
}
// Amounts under a cent show four places, so a little use doesn't read as none.
const usd = (n) => (n === null || n === undefined ? '—' : `$${Number(n) > 0 && Number(n) < 0.01 ? Number(n).toFixed(4) : Number(n).toFixed(2)}`);

function SuperAdmin({ ctx, billing, billingEvents, allOrgs, reloadBilling, toast }) {
  const { org, refreshOrgs, switchOrg, chooseOrg } = ctx;
  const [newOrg, setNewOrg] = useState(false);
  const spend = useMilesSpend(allOrgs);

  if (!billing) return <div className="empty">Billing is not available for this organization.</div>;
  const today = billingToday();

  return (
    <>
      <div className="btnrow" style={{ justifyContent: 'flex-end', marginTop: 0 }}>
        <button className="btn ghost small" onClick={chooseOrg}>Switch organization</button>
      </div>
      <SuperBilling ctx={ctx} billing={billing} events={billingEvents} reload={reloadBilling} toast={toast} />

      <DefaultBundles toast={toast} />

      <DefaultPrices toast={toast} />

      <section>
        <div className="sectionhead">
          <h2>All organizations</h2>
          <span className="note"><button type="button" className="capadd" onClick={() => setNewOrg(true)}>+ Organization</button></span>
        </div>
        <p className="meta">Miles spending is counted from every reply at the model's price per token. Allowances reset on the 1st; a trial’s is one amount for the whole trial.</p>
        <div className="rowlist">
          {allOrgs.map((o) => {
            const st = accessState(o, today);
            return (
              <div key={o.id} className="row">
                <div>
                  <div className="t">{o.name}</div>
                  <div className="s">
                    {o.subtitle}
                    {o.members !== undefined ? ` / ${o.members} people, ${o.behaviors} ${termFor(o).many}` : ''}
                  </div>
                  <div className="tagrow">
                    <Tag type="plain">{PLAN_LABEL[st.full ? st.plan : 'free'] ?? o.plan}{o.billing_cycle && st.status !== 'override' ? `, ${o.billing_cycle}` : ''}</Tag>
                    <Tag type={STATUS_TONE[st.status]}>{STATUS_LABEL[st.status]}{st.until ? ` to ${st.until}` : ''}</Tag>
                    {o.override_note && st.status === 'override' && <Tag type="plain">{o.override_note}</Tag>}
                    {o.has_example_content && <Tag type="plain">Example content</Tag>}
                  </div>
                  {spend[o.id] && (
                    <div className="s">{spend[o.id].access === 'trial_ended'
                      ? `Miles: trial ended, no included credit. Bought credit left, at cost: ${usd(Math.max(0, spend[o.id].allowance - spend[o.id].spent))}`
                      : `Miles ${spend[o.id].access === 'trial' ? 'this trial' : 'this month'}: ${usd(spend[o.id].spent)} of ${usd(spend[o.id].allowance)}, ${usd(Math.max(0, spend[o.id].allowance - spend[o.id].spent))} left`}</div>
                  )}
                </div>
                <div className="rowactions">
                  <button className="btn ghost small" disabled={o.id === org.id} onClick={() => switchOrg(o.id)}>
                    {o.id === org.id ? 'Open' : 'Switch to'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {newOrg && (
        <NewOrganization onClose={() => setNewOrg(false)} toast={toast}
          onDone={async () => { setNewOrg(false); await refreshOrgs(); reloadBilling(); }} />
      )}
    </>
  );
}

/** Free checks finished, email opt-ins and trials started, by the source on the link that brought them. */
function CampaignSources() {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getCampaignCounts().then(setRows).catch(() => setFailed(true)); }, []);
  const label = (r) => [r.utm_source, r.utm_medium, r.utm_campaign, r.ref && `partner ${r.ref}`].filter(Boolean).join(' / ') || 'No source';
  const n = (k, one) => `${k} ${k === 1 ? one : `${one}s`}`;
  return (
    <section>
      <div className="sectionhead"><h2>Free checks by source</h2></div>
      {failed && <p className="meta">These counts didn’t load. Reload to try again.</p>}
      {!failed && !rows && <p className="meta">Loading…</p>}
      {rows && !rows.length && <p className="meta">Nothing counted yet.</p>}
      <div className="rowlist">
        {(rows ?? []).map((r) => (
          <div key={label(r)} className="row">
            <div>
              <div className="t">{label(r)}</div>
              <div className="s">{n(r.completions, 'completion')}, {n(r.optins, 'opt-in')}, {n(r.trials, 'trial')}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Who to mail: everyone still on the tips list, as a file with each person's unsubscribe links. */
function TipsList() {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getCampaignList().then(setRows).catch(() => setFailed(true)); }, []);
  const download = () => {
    const url = URL.createObjectURL(new Blob([mailingCsv(rows, window.location.origin, import.meta.env.VITE_SUPABASE_URL)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'tips-list.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 800);
  };
  return (
    <section>
      <div className="sectionhead"><h2>Tips mailing list</h2></div>
      {failed && <p className="meta">The list didn’t load. Reload to try again.</p>}
      {!failed && !rows && <p className="meta">Loading…</p>}
      {rows && (
        <>
          <p className="meta">{rows.length} {rows.length === 1 ? 'person' : 'people'} on the list. The file has each address, the date they joined and their unsubscribe links.</p>
          {rows.length > 0 && <button type="button" className="btn ghost small" onClick={download}>Download list (CSV)</button>}
        </>
      )}
    </section>
  );
}

const PLAN_LABEL = {
  free: 'Champion only, free tier',
  small: 'Up to 9 people',
  unlimited: 'Unlimited people'
};

/** Days since the behavior of the week was last changed, when that is over a week. */
function staleWeek(org) {
  if (!org.weekly_set_at) return null;
  const days = Math.floor((Date.now() - new Date(org.weekly_set_at)) / 86400000);
  return days > 7 ? days : null;
}

/** Super user: the four bundles for everyone who has no price or allowance of their own. */
export function DefaultBundles({ toast }) {
  const [p, setP] = useState(null);
  const [miles, setMiles] = useState(null);
  useEffect(() => {
    getAllBundlePricing().then(setP).catch(() => setP(null));
    getMilesAllowances().then(setMiles).catch(() => setMiles(null));
  }, []);
  if (!p || !miles) return null;
  const save = async (next) => { setP(next); try { await setBundlePricing(next); toast('Price saved.'); } catch (e) { toast(e.message); } };
  const field = (label, value, onSave) => (
    <div><label className="fl">{label}<input type="text" inputMode="decimal" defaultValue={value}
      onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0 && n !== Number(value)) onSave(n); }} /></label></div>
  );
  const allow = (plan) => (n) => setMilesAllowance(plan, n).then(() => { setMiles({ ...miles, [plan]: n }); toast('Allowance saved.'); }).catch((e) => toast(e.message));
  return (
    <section>
      <div className="sectionhead"><h2>Plans</h2><span className="note">Everyone without their own price</span></div>
      <div className="settinggrid">
        {BUNDLES.map((b) => (
          <div key={b.id} className="panel">
            <h4 className="paneltitle">{b.name}</h4>
            {[['monthly', 'a month'], ['yearly', 'a year']].map(([c, per]) => (
              <div key={c} className="tworow">
                {[['small', 'Up to 9'], ['large', `10 to ${p.included}`]].map(([size, who]) => (
                  <React.Fragment key={size}>{field(`${who}, ${per}`, p[b.id][`${size}_${c}`],
                    (n) => save({ ...p, [b.id]: { ...p[b.id], [`${size}_${c}`]: n } }))}</React.Fragment>
                ))}
              </div>
            ))}
            {field('Miles a month, $ at cost', miles[b.id], allow(b.id))}
          </div>
        ))}
        <div className="panel">
          <h4 className="paneltitle">All bundles</h4>
          {field('People covered by the larger price', p.included, (n) => save({ ...p, included: n }))}
          {field('Each added person, a month', p.extra_monthly, (n) => save({ ...p, extra_monthly: n }))}
          {field('Each added person, a year', p.extra_yearly, (n) => save({ ...p, extra_yearly: n }))}
          {field('Extra Miles: price ÷ our cost', p.credit_multiplier, (n) => n > 0 && save({ ...p, credit_multiplier: n }))}
          {field('Miles for a whole trial, $ at cost', miles.trial, allow('trial'))}
        </div>
      </div>
      <p className="meta">A new price reaches a subscriber only when they next change their plan.</p>
    </section>
  );
}

/**
 * Super user: the prices quoted on the sign-in page and copied onto each new
 * organization. Each organization's own prices are set separately, above.
 */
function DefaultPrices({ toast }) {
  const [r, setR] = useState(null);
  useEffect(() => { getPlatformPricing().then(setR).catch(() => setR(null)); }, []);
  if (!r) return null;
  const set = (plan, cycle) => async (e) => {
    const next = { ...r, [plan]: { ...r[plan], [cycle]: Number(e.target.value) || 0 } };
    setR(next);
    try { await setPlatformPricing(next); toast('Default price saved.'); } catch (err) { toast(err.message); }
  };
  return (
    <section>
      <div className="sectionhead"><h2>Older plans’ prices</h2><span className="note">Copied onto new organizations</span></div>
      <div className="settinggrid">
        {[['small', 'Up to 9 people'], ['unlimited', 'Unlimited people']].map(([p, name]) => (
          <div key={p} className="panel">
            <h4 className="paneltitle">{name}</h4>
            <div className="tworow">
              <div><label className="fl">Monthly</label><input type="text" defaultValue={r[p].monthly} onBlur={set(p, 'monthly')} /></div>
              <div><label className="fl">Yearly</label><input type="text" defaultValue={r[p].yearly} onBlur={set(p, 'yearly')} /></div>
            </div>
          </div>
        ))}
      </div>
      <p className="meta">Changing these does not change any existing organization's prices. Set those under Rates for each organization.</p>
    </section>
  );
}

const cadenceLine = (org) => {
  const c = org.botw_cadence ?? 'weekly';
  if (c === 'daily') return 'each weekday';
  if (c === 'monthly') return `each month on day ${org.botw_day ?? 1}`;
  return 'each Monday';
};

/** How often the featured behavior turns over. */
function BotwCadence({ org, toast, refreshOrgs, reload }) {
  const cadence = org.botw_cadence ?? 'weekly';
  const day = org.botw_day ?? 1;
  const save = async (next) => {
    try { await setBotwCadence(org.id, next); toast('Cadence set.'); await refreshOrgs(); reload(); }
    catch (e) { toast(e.message); }
  };
  return (
    <div className="cadrow">
      <label className="fl" htmlFor="cadSel">Refresh cadence</label>
      <div className="btnrow" style={{ marginTop: 0 }}>
        <select id="cadSel" className="field inline" value={cadence} onChange={(e) => save({ cadence: e.target.value, day })}>
          <option value="daily">Daily (weekdays)</option>
          <option value="weekly">Weekly (Mondays)</option>
          <option value="monthly">Monthly</option>
        </select>
        {cadence === 'monthly' && (
          <select className="field inline" value={day} aria-label="Day of the month"
            onChange={(e) => save({ cadence, day: Number(e.target.value) })}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Day {d}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

/**
 * The top of the People tab: the plan that sets how many people fit, and its
 * status. Clicking the status opens Plan and billing.
 */
function PlanSummary({ ctx, billing, onOpen }) {
  if (!billing) return null;
  const st = billing.state;
  const plan = planName(billing) ?? PLAN_LABEL[st.full ? st.plan : 'free'] ?? st.plan;
  return (
    <section>
      <div className="sectionhead"><h2>Plan</h2><span className="note">Sets how many people fit</span></div>
      <div className="rowlist">
        <div className="row">
          <div>
            <div className="t">{plan}</div>
            <div className="s">
              Seats in use: {billing.seats_used}{billing.seats_allowed ? ` of ${billing.seats_allowed}` : ', no limit'}
              {st.until ? ` / ${st.status === 'trial' ? 'trial ends' : st.status === 'grace' ? 'grace ends' : 'through'} ${longDate(st.until)}` : ''}
            </div>
          </div>
          <div className="rowactions">
            <button className="tagbtn" onClick={onOpen} title="Open Plan and billing">
              <Tag type={STATUS_TONE[st.status]}>{STATUS_LABEL[st.status]}</Tag>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The organization's logo, which replaces the initials block in the header. */
function LogoPanel({ org, toast, refreshOrgs }) {
  const [busy, setBusy] = useState(false);
  async function upload(file) {
    if (!file) return;
    setBusy(true);
    try { await setOrgLogo(org.id, file); toast('Logo saved.'); await refreshOrgs(); }
    catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="panel">
      <label className="fl">Logo</label>
      <div className="logoprev"><OrgMark org={org} /></div>
      <div className="btnrow" style={{ marginTop: 0 }}>
        <label className="btn ghost small" style={{ cursor: 'pointer' }}>
          {busy ? 'Uploading…' : org.logo_url ? 'Replace logo' : 'Upload a logo'}
          <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden
            onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {org.logo_url && (
          <button className="btn ghost small danger" onClick={async () => {
            try { await setOrgLogo(org.id, null); toast('Logo removed. The initials are back.'); await refreshOrgs(); }
            catch (e) { toast(e.message); }
          }}>Remove</button>
        )}
      </div>
      <p className="meta">A wide PNG or SVG with a transparent background works best. It sits on a white tile in the header.</p>
    </div>
  );
}

function AccentPicker({ org, toast, refreshOrgs }) {
  const [hex, setHex] = useState(org.accent ?? '#9C7A3C');

  async function apply(value) {
    const v = value.trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) return toast('Use a six digit hex value, like #9C7A3C.');
    try { await updateOrganization(org.id, { accent: v }); await refreshOrgs(); }
    catch (e) { toast(e.message); }
  }

  return (
    <div className="colorrow">
      <input id="accent" type="color" value={hex}
        onChange={(e) => { setHex(e.target.value); apply(e.target.value); }} />
      <input type="text" value={hex} spellCheck={false}
        onChange={(e) => setHex(e.target.value)}
        onBlur={(e) => apply(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && apply(e.target.value)} />
      <button className="btn ghost small" onClick={() => apply(hex)}>Apply</button>
    </div>
  );
}

function PurposeForm({ org, onClose, onDone, toast }) {
  const [f, setF] = useState({
    name: org.name, subtitle: org.subtitle ?? '', initials: org.initials ?? '',
    accent: org.accent ?? '#9C7A3C', mission: org.mission ?? '', vision: org.vision ?? '', creed: org.creed ?? ''
  });
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!f.name.trim()) return toast('The organization needs a name.');
    setBusy(true);
    try { await updateOrganization(org.id, f); toast('Purpose updated.'); onDone(); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Purpose and identity" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">Subtitle</label>
      <input type="text" value={f.subtitle} onChange={(e) => setF({ ...f, subtitle: e.target.value })} />
      <div className="tworow">
        <div>
          <label className="fl">Initials</label>
          <input type="text" maxLength={3} value={f.initials}
            onChange={(e) => setF({ ...f, initials: e.target.value.toUpperCase() })} />
        </div>
        <div>
          <label className="fl">Accent color</label>
          <input type="text" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} />
        </div>
      </div>
      <label className="fl">Shared purpose/mission</label>
      <textarea rows={3} value={f.mission} onChange={(e) => setF({ ...f, mission: e.target.value })} />
      <label className="fl">Vision/Where we are going</label>
      <textarea rows={3} value={f.vision} onChange={(e) => setF({ ...f, vision: e.target.value })} />
      <label className="fl">Creed, the line on Home</label>
      <textarea rows={3} value={f.creed} onChange={(e) => setF({ ...f, creed: e.target.value })} />
    </Modal>
  );
}

/** Turns what the server reported into one plain sentence for the admin. */
function welcomeMessage(who, welcome) {
  if (!welcome) return `${who} was added.`;
  if (welcome.sent) return `${who} was added, and the invitation is on its way.`;
  if (welcome.reason === 'not requested') return `${who} was added. No invitation was sent, so they can’t sign in yet.`;
  return `${who} was added, but the invitation did not go out: ${welcome.reason}`;
}

function AddPerson({ ctx, onClose, onDone, toast }) {
  const [f, setF] = useState({ email: '', name: '', role: 'member', sendWelcome: true, teamId: '' });
  const [teams, setTeams] = useState(ctx.teams);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const { teamId } = f;
      if (!(await agreeToSeats(ctx.org.id, 1))) return;
      const res = await createUser(ctx.org.id, f);
      // They already have an account, so they get an invitation and join when they accept it.
      if (res?.invited) {
        toast(res.welcome?.sent ? `${f.name || f.email} already has an account. We emailed them an invitation to join.` : `The invitation did not go out: ${res.welcome?.reason ?? 'try again'}`, 9000);
        onDone();
        return;
      }
      // The team is set right after the account exists, so the account
      // service needs no change.
      if (res?.id && teamId) await addToTeam(ctx.org.id, teamId, res.id);
      // Held a little longer when something went wrong, so it can be read.
      toast(welcomeMessage(f.name || f.email, res?.welcome), res?.welcome && !res.welcome.sent && res.welcome.reason !== 'not requested' ? 9000 : 3500);
      onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="New person" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
      </>}>
      <p className="quiet">They join {ctx.org.name} and see only this organization's data. They confirm their email and choose their own password from a link we send. Someone who already has an account gets an invitation to accept instead.</p>
      <label className="fl">Email</label>
      <input type="text" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">Role</label>
      <select className="field" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
        {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <p className="meta" style={{ marginTop: 6 }}>{ROLES.find((r) => r.id === f.role)?.can}</p>
      <label className="fl" htmlFor="newPersonTeam">First team, optional</label>
      <TeamSelect teams={teams} value={f.teamId} id="newPersonTeam"
        onChange={(teamId) => setF({ ...f, teamId: teamId ?? '' })}
        onCreate={async (name) => {
          try {
            const t = await createTeam(ctx.org.id, name, { join: false });
            setTeams([...teams, t].sort((a, b) => a.name.localeCompare(b.name)));
            setF({ ...f, teamId: t.id });
          } catch (e) { toast(e.message); }
        }} />
      <CheckOption on={f.sendWelcome} set={(v) => setF({ ...f, sendWelcome: v })}>Send the invitation email when I save</CheckOption>
      <p className="meta" style={{ marginTop: 4 }}>
        {f.sendWelcome
          ? 'It has a link, good for 4 days, to confirm their email and choose a password. They show as “Invited, not confirmed yet” until they do.'
          : 'They are added but can’t sign in until you send the invitation.'}
      </p>
    </Modal>
  );
}

function SetPassword({ member, onClose, toast }) {
  const [pw, setPw] = useState('');
  return (
    <Modal title={`Reset password for ${member.display_name}`} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={async () => {
          try { const res = await resetUserPassword(member.user_id, pw); toast(res?.emailed ? 'Their account holds private survey results, so we emailed them a link to choose the password themselves.' : 'Password reset.', res?.emailed ? 9000 : undefined); onClose(); }
          catch (e) { toast(e.message); }
        }}>Set password</button>
      </>}>
      <label className="fl">New password</label>
      <PasswordInput value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least eight characters" />
    </Modal>
  );
}

function NewOrganization({ onClose, onDone, toast }) {
  const [f, setF] = useState({ name: '', subtitle: '', initials: '', accent: '#9C7A3C', mission: '', vision: '', creed: '' });
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!f.name.trim()) return toast('Name the organization first.');
    setBusy(true);
    try { await createOrganization(f); toast(`${f.name} created. Add its champion next.`); onDone(); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="New organization" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Creating…' : 'Create organization'}</button>
      </>}>
      <p className="quiet">It starts empty. Add a culture champion, then build the behaviors with them.</p>
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">Subtitle</label>
      <input type="text" placeholder="Where they are, or which team" value={f.subtitle}
        onChange={(e) => setF({ ...f, subtitle: e.target.value })} />
      <label className="fl">Initials</label>
      <input type="text" maxLength={3} value={f.initials} onChange={(e) => setF({ ...f, initials: e.target.value.toUpperCase() })} />
      <label className="fl">Accent color</label>
      <input type="text" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} />
      <label className="fl">Shared purpose/mission</label>
      <textarea rows={2} value={f.mission} onChange={(e) => setF({ ...f, mission: e.target.value })} />
      <label className="fl">Vision/Where they are going</label>
      <textarea rows={2} value={f.vision} onChange={(e) => setF({ ...f, vision: e.target.value })} />
    </Modal>
  );
}

/**
 * Everything behind a person's star count: recognition and awards, each
 * with its star. Recognition opens its record; an award opens the Awards page.
 */
function ReceivedList({ ctx, member, rows, onClose }) {
  const byId = Object.fromEntries(ctx.behaviors.map((b) => [b.id, b]));
  const recs = rows.filter((x) => x.kind === 'recognition').length;
  const awards = rows.length - recs;
  return (
    <Modal title={`Recognition for ${member.display_name}`} onClose={onClose} wide
      footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <p className="meta">
        {recs} recognition{recs === 1 ? '' : 's'} and {awards} award{awards === 1 ? '' : 's'} received.
      </p>
      {rows.length ? (
        <div className="runlist">
          {rows.map((x) => {
            if (x.kind === 'award') {
              const g = x.g;
              return (
                <button key={`award-${g.id}`} className="runrow" onClick={() => { onClose(); ctx.goto('wall'); }}>
                  <Crest height={22} pips={Math.max(1, (g.award?.valueIds ?? []).length)} />
                  <span>
                    <b>{g.award?.name ?? 'Award'}</b>
                    <small className="who2">
                      <Avatar person={findPerson(ctx.people, { id: g.granted_by, name: g.granted_by_name })} name={g.granted_by_name} size={14} />
                      Award from {g.granted_by_name}{g.team_id ? ` · to the ${g.recipient_name} team` : ''}
                    </small>
                  </span>
                  <span className="w">{fmtDay(g.granted_at)}</span>
                </button>
              );
            }
            const r = x.r;
            const b = byId[r.behavior_id];
            return (
              <button key={r.id} className="runrow" onClick={() => { onClose(); ctx.openRecord('recognition', r.id); }}>
                <GoldStar size={20} />
                <span>
                  <b>{r.title || (b ? b.title : 'Recognition')}</b>
                  <small className="who2">
                    <Avatar person={findPerson(ctx.people, { id: r.author_id, name: r.author_name })} name={r.author_name} size={14} />
                    from {r.author_name}{b ? <> · <N n={b.number} /> {b.title}</> : ''}
                  </small>
                </span>
                <span className="w">{fmtDay(r.created_at)}</span>
              </button>
            );
          })}
        </div>
      ) : <div className="empty">Nothing yet. Recognition and awards they receive show here.</div>}
    </Modal>
  );
}

function AwardTypeForm({ award, values, onSave, onClose, toast }) {
  const [f, setF] = useState({
    name: award?.name ?? '', description: award?.description ?? '',
    grantable_to: award?.grantable_to ?? 'member',
    grant_cap: award?.grant_cap ?? 1, cap_period: award?.cap_period ?? 'quarter',
    limited: award ? !!award.grant_cap : true,
    active: award?.active ?? true, valueIds: award?.valueIds ?? []
  });
  const [busy, setBusy] = useState(false);
  const toggle = (id) => setF({ ...f, valueIds: f.valueIds.includes(id) ? f.valueIds.filter((x) => x !== id) : [...f.valueIds, id] });

  async function save() {
    if (!f.name.trim()) return toast('Name the award.');
    if (!f.valueIds.length) return toast('Pick at least one Value it stands for.');
    setBusy(true);
    try {
      await onSave({
        name: f.name.trim(), description: f.description, grantable_to: f.grantable_to, active: f.active,
        grant_cap: f.limited ? Number(f.grant_cap) || 1 : null, cap_period: f.limited ? f.cap_period : null,
        valueIds: f.valueIds
      });
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={award ? 'Edit award' : 'New award'} onClose={onClose} wide
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save award'}</button>
      </>}>
      <div className="badgehead">
        <span className="badgeart"><Crest height={56} pips={Math.max(1, f.valueIds.length)} /></span>
        <span className="meta">One pip on the crest for each Value it stands for.</span>
      </div>
      <label className="fl">Name</label>
      <input type="text" value={f.name} placeholder="The Horizon Award" onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">What it is for</label>
      <textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <label className="fl">Values it stands for</label>
      <div className="tagrow">
        {values.map((v) => (
          <button key={v.id} className="pill value" aria-pressed={f.valueIds.includes(v.id)} onClick={() => toggle(v.id)}>{v.name}</button>
        ))}
      </div>
      <label className="fl">Given to</label>
      <div className="tagrow">
        {[['member', 'A person'], ['team', 'A team'], ['both', 'Either']].map(([k, l]) => (
          <button key={k} className="pill" aria-pressed={f.grantable_to === k} onClick={() => setF({ ...f, grantable_to: k })}>{l}</button>
        ))}
      </div>
      <label className="fl">Limit per leader</label>
      <div className="tworow">
        <CheckOption on={f.limited} set={(v) => setF({ ...f, limited: v })}>Limit how often each leader can give it</CheckOption>
        {f.limited && (
          <span className="who2">
            <input type="number" min="1" style={{ width: 70 }} value={f.grant_cap}
              onChange={(e) => setF({ ...f, grant_cap: e.target.value })} />
            <span>per</span>
            <select className="field inline" value={f.cap_period} onChange={(e) => setF({ ...f, cap_period: e.target.value })}>
              <option value="month">month</option><option value="quarter">quarter</option><option value="year">year</option>
            </select>
          </span>
        )}
      </div>
      {award && (
        <CheckOption on={!f.active} set={(v) => setF({ ...f, active: !v })}>Archived: no longer given, but stays on every wall it is already on</CheckOption>
      )}
    </Modal>
  );
}

/**
 * What this organization calls its behaviors. Every screen takes its wording
 * from here: a portal set to Foundations says Foundations everywhere.
 */
const CLOSE_PCTS = [10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 85, 90, 95, 100];

/**
 * When a pulse round closes: the share of active members who must rate every
 * behavior, where participation stands now, and closing the round by hand.
 * The database checks that only an admin does either.
 */
function PulseRounds({ ctx, toast }) {
  const { org, term, refreshOrgs, refreshActivity } = ctx;
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => getPulseStatus(org.id).then(setSt).catch(() => setSt(null));
  useEffect(() => { load(); }, [org.id]);

  // After a change, say so if the round closed because of it.
  const after = async (next, before, said) => {
    setSt(next);
    await refreshOrgs();
    refreshActivity();
    toast(next && before && next.round > before.round
      ? `Round ${before.round} closed. Round ${next.round} is open.`
      : said);
  };

  async function setPct(pct) {
    setBusy(true);
    try { await after(await setPulseClosePct(org.id, pct), st, `Rounds close at ${pct}%.`); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  async function closeNow() {
    const ok = await confirmAction({
      title: `Close round ${st.round} now?`,
      body: `Its results are kept as they are, dated today, and round ${st.round + 1} opens. ` +
        `Everyone is then asked about every ${term.one} again.`,
      action: `Close round ${st.round}`
    });
    if (!ok) return;
    setBusy(true);
    try { await after(await closePulseRound(org.id), st, `Round ${st.round} closed.`); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  const pct = st?.pct ?? org.pulse_close_pct ?? 80;
  return (
    <div className="panel">
      <label className="fl" htmlFor="pulseClose">Close a survey round at</label>
      <select id="pulseClose" className="field" value={pct} disabled={busy}
        onChange={(e) => setPct(Number(e.target.value))}>
        {!CLOSE_PCTS.includes(pct) && <option value={pct}>{pct}%</option>}
        {CLOSE_PCTS.map((n) => <option key={n} value={n}>{n}%</option>)}
      </select>
      <p className="meta">
        Participation is the people who have rated every {term.one}, divided by the active
        members. The round closes, and gets its date, when it reaches this. Inactive members are
        not counted.
      </p>
      {!st ? null : !st.total ? (
        <p className="meta">The survey starts once your {term.many} are written.</p>
      ) : (
        <>
          <div className="metrics" style={{ margin: '10px 0' }}>
            <div className="metric">
              <div className="n">{st.done} of {st.members}</div>
              <div className="l">People finished in round {st.round}</div>
            </div>
            <div className="metric">
              <div className="n">{st.participation}%</div>
              <div className="l">Participation, closes at {pct}% ({st.target} {st.target === 1 ? 'person' : 'people'})</div>
            </div>
          </div>
          <div className="btnrow">
            <button className="btn ghost small danger" onClick={closeNow} disabled={busy || !st.answers}
              title={st.answers ? `Close round ${st.round} with the answers it has` : 'Nothing has been answered in this round yet'}>
              Close Round Now
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TermSetting({ ctx, toast }) {
  const { org, refreshOrgs, term } = ctx;
  const [one, setOne] = useState(org.behavior_label ?? '');
  const [many, setMany] = useState(org.behavior_label_plural ?? '');
  const [busy, setBusy] = useState(false);
  const changed = (one.trim() !== (org.behavior_label ?? '')) || (many.trim() !== (org.behavior_label_plural ?? ''));

  async function save() {
    const a = one.trim(), b = many.trim();
    if ((a && !b) || (!a && b)) return toast('Give both words, or leave both empty for "Behavior" and "Behaviors".');
    setBusy(true);
    try {
      await updateOrganization(org.id, { behavior_label: a || null, behavior_label_plural: b || null });
      await refreshOrgs();
      toast(a ? `Every screen now says ${b}.` : 'Back to Behaviors.');
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <label className="fl" htmlFor="termOne">What you call behaviors</label>
      <div className="tworow">
        <input id="termOne" type="text" placeholder="Behavior" value={one} onChange={(e) => setOne(e.target.value)} />
        <input id="termMany" type="text" placeholder="Behaviors" value={many} onChange={(e) => setMany(e.target.value)} aria-label="Plural" />
      </div>
      <p className="meta">One and many, for example Foundation and Foundations. Now: {term.One} / {term.Many}.</p>
      <div className="btnrow" style={{ marginTop: 6 }}>
        <button className="btn small" onClick={save} disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}


/** R8: the org's own names for each Execute kind, and when its year starts. */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function ItemNames({ ctx, toast }) {
  const { org, refreshOrgs } = ctx;
  const start = () => Object.fromEntries(Object.keys(DEFAULT_LABELS).map((k) => [k, [...(org.item_labels?.[k] ?? ['', ''])]]));
  const [names, setNames] = useState(start);
  const [fy, setFy] = useState(org.fiscal_year_start ?? 1);
  const [busy, setBusy] = useState(false);

  async function save() {
    const labels = {};
    for (const [k, [a, b]] of Object.entries(names)) {
      const one = a.trim(), many = b.trim();
      if (!one && !many) continue;
      if (!one || !many) return toast(`Give both words for ${DEFAULT_LABELS[k][0]}, or leave both empty.`);
      labels[k] = [one, many];
    }
    setBusy(true);
    try {
      await updateOrganization(org.id, { item_labels: labels, fiscal_year_start: Number(fy) });
      await refreshOrgs();
      toast('Saved. Every Execute screen uses these names.');
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="panel">
      <label className="fl">What you call each part of Execute</label>
      {Object.entries(DEFAULT_LABELS).map(([k, [one, many]]) => (
        <div className="tworow" key={k} style={{ marginBottom: 6 }}>
          <input type="text" placeholder={one} aria-label={`${one}, one`} value={names[k][0]}
            onChange={(e) => setNames({ ...names, [k]: [e.target.value, names[k][1]] })} />
          <input type="text" placeholder={many} aria-label={`${many}, many`} value={names[k][1]}
            onChange={(e) => setNames({ ...names, [k]: [names[k][0], e.target.value] })} />
        </div>
      ))}
      <p className="meta">Leave a pair empty to keep the name shown in grey.</p>
      <label className="fl" htmlFor="fyStart">Your year starts in</label>
      <select id="fyStart" className="field" value={fy} onChange={(e) => setFy(e.target.value)} style={{ maxWidth: 240 }}>
        {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}{i === 0 ? ' (calendar year)' : ''}</option>)}
      </select>
      <p className="meta">Quarters for {DEFAULT_LABELS.rock[1].toLowerCase()} follow this.</p>
      <div className="btnrow" style={{ marginTop: 6 }}>
        <button className="btn small" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}
