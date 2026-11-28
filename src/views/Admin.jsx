import React, { useState, useEffect } from 'react';
import {
  createSystemCategory, deleteSystemCategory, listMembers,
  createUser, updateUserRole, removeUser, resetUserPassword,
  createOrganization, listAllOrganizations,
  updateOrganization, setWeeklyBehavior, setRecentWindow, setPulseCount, updateSystemCategory,
  createValue, updateValue, deleteValue,
  listMeasures, createMeasure, updateMeasure, deleteMeasure,
  getBilling,
  sendWelcomeEmail,
  listBillingEvents, listAccessRequests, approveRequest, declineRequest,
  listOutbox, setAutoAdvance, IS_LOCAL,
  createTeam, setMemberTeam, saveAwardType, setOrgLogo, billingToday, setBotwCadence, setMemberActive, getPlatformPricing, setPlatformPricing,
  resetLocalData, signOut, getPulseStatus, setPulseClosePct, closePulseRound
} from '../lib/api.js';
import { ChampionBilling, SuperBilling } from './Billing.jsx';
import { ClearExamplesButton } from '../components/examples.jsx';
import { Rotation } from './Cadence.jsx';
import { accessState, STATUS_LABEL, STATUS_TONE, longDate } from '../lib/billing.js';
import { pad, N, Tag, Modal, Avatar, findPerson, useToast, confirmAction, OrgMark, PasswordInput } from '../components/ui.jsx';
import { Crest, GoldStar } from '../components/badges.jsx';
import { recentPeriods, cadenceOf, UNIT } from '../lib/gamify.js';
import { termFor } from '../lib/term.js';
import { DEFAULT_LABELS } from '../components/items.jsx';

const NEW_TEAM = '__new__';

/**
 * One dropdown for choosing, creating and moving: pick a team, or pick
 * "Create a new team" and name it on the spot.
 */
export function TeamSelect({ teams, value, onChange, onCreate, id }) {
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
      <option value="">No team</option>
      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      <option value={NEW_TEAM}>+ Create a new team…</option>
    </select>
  );
}

const money = (n) => (n || n === 0 ? `$${Number(n).toLocaleString()}` : '—');

const ROLES = [
  { id: 'member', label: 'Member', can: 'Reads everything, posts recognition and stories, answers the pulse' },
  { id: 'leader', label: 'Leader', can: 'The above, plus can make value awards and sees Track' },
  { id: 'admin', label: 'Admin', can: 'The above, plus edits content and manages people. Several people can hold this.' },
  { id: 'champion', label: 'Culture champion', can: 'Admin rights, plus manages subscription, and the one seat that keeps working if the subscription lapses. Only one person holds it.' }
];

export default function Admin({ ctx }) {
  const { org, isSuper, behaviors, systems, values, teams, activity, awardTypes, term,
    reload, openBehavior, refreshOrgs, switchOrg } = ctx;
  const [members, setMembers] = useState([]);
  const [name, setName] = useState('');
  const [modal, setModal] = useState(null);
  const [allOrgs, setAllOrgs] = useState([]);
  const [measures, setMeasures] = useState([]);
  const [billing, setBilling] = useState(null);
  const toast = useToast();

  const [billingEvents, setBillingEvents] = useState([]);
  const loadBilling = () => {
    getBilling(org.id).then(setBilling).catch(() => setBilling(null));
    listBillingEvents(org.id).then(setBillingEvents).catch(() => setBillingEvents([]));
  };
  useEffect(() => { loadBilling(); }, [org.id]);

  const loadMeasures = () => listMeasures(org.id).then(setMeasures).catch(() => setMeasures([]));
  useEffect(() => { loadMeasures(); }, [org.id]);

  const [requests, setRequests] = useState([]);
  const [outbox, setOutbox] = useState([]);
  const [showMail, setShowMail] = useState(null);

  const loadMembers = () => {
    listMembers(org.id).then(setMembers).catch((e) => toast(e.message));
    listAccessRequests(org.id).then(setRequests).catch(() => setRequests([]));
    listOutbox(org.id).then(setOutbox).catch(() => setOutbox([]));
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

  async function changeTeam(userId, teamId, who) {
    try {
      await setMemberTeam(org.id, userId, teamId);
      toast(teamId ? `${who} moved to ${teams.find((t) => t.id === teamId)?.name ?? 'the team'}.` : `${who} has no team now.`);
      loadMembers(); reload();
    } catch (e) { toast(e.message); }
  }

  async function newTeamFor(userId, name, who) {
    try {
      const t = await createTeam(org.id, name);
      await setMemberTeam(org.id, userId, t.id);
      toast(`Created ${t.name} and moved ${who} to it.`);
      loadMembers(); reload();
    } catch (e) { toast(e.message); }
  }

  // Everything a person has received, newest first: recognition (picked from
  // the list, or older ones that typed their name) and the Value awards that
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
    if (!(await confirmAction({ title: `Remove ${who}?`, body: 'They lose access. Their stories and recognition stay in the record.', action: 'Remove' }))) return;
    try { await removeUser(userId); toast('Person removed.'); loadMembers(); }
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

      {tab === 'billing' && (billing
        ? <ChampionBilling ctx={ctx} billing={billing} events={billingEvents} reload={loadBilling} toast={toast} />
        : <div className="empty">Loading the plan…</div>)}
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
          <span className="note"><button className="btn small" onClick={() => setModal({ kind: 'purpose' })}>Edit</button></span>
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
          <span className="note"><button className="btn small" onClick={() => setModal({ kind: 'value' })}>Add a value</button></span>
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
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'value', v })}>Edit</button>
                  <button className="btn ghost small" onClick={async () => {
                    if (!(await confirmAction({ title: `Delete the value "${v.name}"?`, body: `${term.Many} keep their other values. This cannot be undone.` }))) return;
                    try { await deleteValue(v.id); toast('Value deleted.'); reload(); } catch (e) { toast(e.message); }
                  }}>Delete</button>
                </div>
              </div>
            );
          })}
          {!values.length && <div className="row"><div className="s">No values yet.</div></div>}
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Value awards</h2>
          <span className="note"><button className="btn small" onClick={() => setModal({ kind: 'award' })}>New Value award</button></span>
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
                    <div className="t">{a.name}{a.active === false ? ' (retired)' : ''}</div>
                    <div className="s">
                      {names.join(' · ')} · {a.grantable_to === 'both' ? 'person or team' : a.grantable_to === 'team' ? 'teams' : 'people'}
                      {a.grant_cap ? ` · ${a.grant_cap} per leader per ${a.cap_period}` : ' · no limit'}
                    </div>
                  </div>
                </div>
                <div className="rowactions">
                  <button className="btn ghost small" onClick={() => setModal({ kind: 'award', a })}>Edit</button>
                </div>
              </div>
            );
          })}
          {!awardTypes.length && <div className="row"><div className="s">No Value awards yet.</div></div>}
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Our Systems</h2>
          <span className="note"><button className="btn small" onClick={() => setModal({ kind: 'system' })}>Add a system</button></span>
        </div>
        <p className="meta" style={{ marginTop: -6, marginBottom: 10 }}>
          The ways {org.name} already runs, like hiring, meetings or reviews. Set them here, then build
          {' '}{term.many} into them from Practice, Systems.
        </p>
        <div className="rowlist">
          {systems.map((sys) => (
            <div key={sys.id} className="row">
              <div><div className="t">{sys.name}</div></div>
              <div className="rowactions">
                <span className={usage(sys) ? 'tag' : 'tag warn'}>{term.count(usage(sys))}</span>
                <button className="btn ghost small" onClick={() => setModal({ kind: 'system', s: sys })}>Edit</button>
                <button className="btn ghost small danger" onClick={async () => {
                  if (usage(sys) > 0) return toast(`Remove it from its ${term.count(usage(sys))} first, from Practice, Systems.`);
                  if (!(await confirmAction({ title: `Delete the system "${sys.name}"?`, body: 'This cannot be undone.' }))) return;
                  try { await deleteSystemCategory(sys.id); toast('System deleted.'); reload(); } catch (e) { toast(e.message); }
                }}>Delete</button>
              </div>
            </div>
          ))}
          {!systems.length && <div className="row"><div className="s">No systems yet.</div></div>}
        </div>
      </section>

      <section>
        <div className="sectionhead">
          <h2>Measures</h2>
          <span className="note"><button className="btn small" onClick={() => setModal({ kind: 'measure' })}>Add a measure</button></span>
        </div>
        <p className="prose">
          Define what the {term.many} are meant to move. Recording a value for each period is a
          separate job, done from Track so it can happen on a cycle.
        </p>
        <div className="rowlist">
          {measures.map((m) => (
            <div key={m.id} className="row">
              <div><div className="t">{m.name}</div><div className="s">{m.note}</div></div>
              <div className="rowactions">
                <button className="btn ghost small" onClick={() => setModal({ kind: 'measure', m })}>Edit</button>
                <button className="btn ghost small" onClick={async () => {
                  if (!(await confirmAction({ title: `Delete "${m.name}"?`, body: 'Recorded values for it go too. This cannot be undone.' }))) return;
                  try { await deleteMeasure(m.id); toast('Measure deleted.'); loadMeasures(); } catch (e) { toast(e.message); }
                }}>Delete</button>
              </div>
            </div>
          ))}
          {!measures.length && <div className="row"><div className="s">No measures defined yet.</div></div>}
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
          <label className="switchrow">
            <input type="checkbox" checked={!!org.auto_advance}
              onChange={async (e) => {
                try {
                  await setAutoAdvance(org.id, e.target.checked);
                  toast(e.target.checked
                    ? 'It will now move on by itself each week.'
                    : 'Back to setting it by hand.');
                  await refreshOrgs(); reload();
                } catch (err) { toast(err.message); }
              }} />
            <span>Advance automatically, in rotation order</span>
          </label>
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
                    {r.email} / asked {new Date(r.at).toLocaleDateString()}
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
                      const res = await approveRequest(r.id, role);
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
            <button className="btn small" onClick={() => setModal({ kind: 'invite' })}>Add a person</button>
          </span>
        </div>
        <div className="rowlist">
          {members.map((m) => (
            <div key={m.id} className={m.inactive ? 'row inactiverow' : 'row'}>
              <div className="who2">
                <Avatar person={m} name={m.display_name} size={30} />
                <div>
                  <div className="t">{m.display_name}{m.inactive && <> <Tag type="warn">Inactive</Tag></>}</div>
                  <div className="s">{m.email}{m.inactive ? ' / over the plan\'s seat limit' : ''}</div>
                </div>
              </div>
              <div className="rowactions">
                {m.inactive && (
                  <button className="btn small" onClick={async () => {
                    try { await setMemberActive(m.user_id, true); toast(`${m.display_name} is active again.`); loadMembers(); loadBilling(); }
                    catch (e) { toast(e.message); }
                  }}>Reactivate</button>
                )}
                <TeamSelect teams={teams} value={m.team_id} id={`team-${m.user_id}`}
                  onChange={(teamId) => changeTeam(m.user_id, teamId, m.display_name)}
                  onCreate={(name) => newTeamFor(m.user_id, name, m.display_name)} />
                <button className="linkn" title="Recognition and Value awards received"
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
                  if (!(await confirmAction({ title: `Send ${m.display_name} the welcome email now?`, body: 'It includes a link to set their password.', action: 'Send', danger: false }))) return;
                  try {
                    const res = await sendWelcomeEmail(m.user_id);
                    const w = res?.welcome;
                    toast(w?.sent
                      ? `Welcome email sent to ${m.email}.`
                      : `The welcome email did not go out: ${w?.reason ?? 'unknown reason'}`, w?.sent ? 3500 : 9000);
                    loadMembers();
                  } catch (e) { toast(e.message, 9000); }
                }}>Send welcome</button>
                <button className="btn ghost small" onClick={() => setModal({ kind: 'password', m })}>Password</button>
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
              {[14, 30, 45, 60, 90, 180].map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </select>
            <p className="meta">
              Used on {term.one} pages and in Track. Badges count in the refresh cadence, so this
              reads as the last {recentPeriods(org)} {UNIT[cadenceOf(org).kind][recentPeriods(org) === 1 ? 'one' : 'many']} there.
            </p>
          </div>

          <TermSetting ctx={ctx} toast={toast} />
          <ItemNames ctx={ctx} toast={toast} />

          <div className="panel">
            <label className="fl">6C tags</label>
            <label className="toggle">
              <input type="checkbox" checked={org.show_categories !== false}
                onChange={async (e) => {
                  const on = e.target.checked;
                  try {
                    await updateOrganization(org.id, { show_categories: on });
                    toast(on ? 'Category tags are on.' : 'Category tags are off.');
                    await refreshOrgs();
                  } catch (err) { toast(err.message); }
                }} />
              <span>Show 6C tags: Character, Connection, Craft, Cause, Change and Cheer on {term.many}</span>
            </label>
            <p className="meta">
              On, the home page explains the six categories and Track adds coverage by category.
              Off, the tags and category filters are hidden. {term.Many} keep their categories either way.
            </p>
          </div>

          <div className="panel">
            <label className="fl" htmlFor="pulseSel">Quick pulse per sign-in</label>
            <select id="pulseSel" className="field" value={org.pulse_per_signin ?? 2}
              onChange={async (e) => {
                try { await setPulseCount(org.id, Number(e.target.value)); toast('Pulse size set.'); await refreshOrgs(); reload(); }
                catch (err) { toast(err.message); }
              }}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{term.count(n)}</option>)}
            </select>
            <p className="meta">How many {term.many} a person is asked to rate when they sign in.</p>
          </div>

          <PulseRounds ctx={ctx} toast={toast} />

        </div>
      </section>

      {IS_LOCAL && ctx.role === 'champion' && (
        <section>
          <div className="sectionhead"><h2>Demo data</h2><span className="note">Demo only, culture champion only</span></div>
          <div className="panel">
            <p className="meta" style={{ marginTop: 0 }}>
              Puts everything in this demo back to the seeded organizations, people and content, and signs you out.
            </p>
            <div className="btnrow">
              <button className="btn ghost small danger" onClick={async () => {
                if (!(await confirmAction({ title: 'Reset the demo data?', body: 'Everything goes back to the seeded organizations, people and content, and you are signed out. This cannot be undone.', action: 'Reset' }))) return;
                resetLocalData(); signOut();
              }}>Reset demo data</button>
            </div>
          </div>
        </section>
      )}

      {IS_LOCAL && outbox.length > 0 && (
        <section>
          <div className="sectionhead">
            <h2>Email outbox</h2>
            <span className="note">Local mode only, nothing is actually sent ({outbox.length})</span>
          </div>
          <div className="rowlist">
            {outbox.slice(0, 8).map((m) => (
              <div key={m.id} className="row">
                <div>
                  <div className="t">{m.subject}</div>
                  <div className="s">To {m.to} / {new Date(m.at).toLocaleString()}</div>
                </div>
                <button className="btn ghost small" onClick={() => setShowMail(m)}>Read</button>
              </div>
            ))}
          </div>
        </section>
      )}
      </>
      )}

      {showMail && (
        <Modal title={showMail.subject} onClose={() => setShowMail(null)} wide
          footer={<button className="btn ghost" onClick={() => setShowMail(null)}>Close</button>}>
          <div className="meta">To {showMail.to}</div>
          <pre>{showMail.body}</pre>
        </Modal>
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
        <ValueForm value={modal.v} term={term} categories={ctx.categories} onClose={() => setModal(null)} toast={toast}
          onSave={async (fields) => {
            if (modal.v) await updateValue(modal.v.id, fields);
            else await createValue(org.id, fields);
            toast(modal.v ? 'Value updated.' : 'Value added.');
            setModal(null); reload();
          }} />
      )}
      {modal?.kind === 'measure' && (
        <MeasureForm measure={modal.m} onClose={() => setModal(null)} toast={toast}
          onSave={async (fields) => {
            if (modal.m) await updateMeasure(modal.m.id, fields);
            else await createMeasure(org.id, fields);
            toast(modal.m ? 'Measure updated.' : 'Measure added.');
            setModal(null); loadMeasures();
          }} />
      )}
      {modal?.kind === 'system' && (
        <SystemForm category={modal.s} term={term} onClose={() => setModal(null)} toast={toast}
          onSave={async (fields) => {
            try {
              if (modal.s) await updateSystemCategory(modal.s.id, fields);
              else await createSystemCategory(org.id, fields.name, systems.length + 1);
              toast(modal.s ? 'System saved.' : 'System added.'); setModal(null); reload();
            } catch (e) { toast(e.message); }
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
      <button className="tab" aria-pressed={tab === 'settings'} onClick={() => go('settings')}>Settings</button>
    </div>
  );
}

/**
 * Everything that is the super user's job, in one place: what this
 * organization is charged, whether it has paid, and the other organizations.
 */
function SuperAdmin({ ctx, billing, billingEvents, allOrgs, reloadBilling, toast }) {
  const { org, refreshOrgs, switchOrg, chooseOrg } = ctx;
  const [newOrg, setNewOrg] = useState(false);

  if (!billing) return <div className="empty">Billing is not available for this organization.</div>;
  const today = billingToday();

  return (
    <>
      <div className="btnrow" style={{ justifyContent: 'flex-end', marginTop: 0 }}>
        <button className="btn ghost small" onClick={chooseOrg}>Switch organization</button>
      </div>
      <SuperBilling ctx={ctx} billing={billing} events={billingEvents} reload={reloadBilling} toast={toast} />

      <DefaultPrices toast={toast} />

      <section>
        <div className="sectionhead">
          <h2>All organizations</h2>
          <span className="note"><button className="btn small" onClick={() => setNewOrg(true)}>New organization</button></span>
        </div>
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
      <div className="sectionhead"><h2>Default prices</h2><span className="note">Sign-in page and new organizations</span></div>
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
  const plan = PLAN_LABEL[st.full ? st.plan : 'free'] ?? st.plan;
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

function MeasureForm({ measure, onSave, onClose, toast }) {
  const [f, setF] = useState({ name: measure?.name ?? '', note: measure?.note ?? '' });
  return (
    <Modal title={measure ? `Edit ${measure.name}` : 'Add a measure'} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => {
          if (!f.name.trim()) return toast('Name the measure first.');
          onSave({ name: f.name.trim(), note: f.note.trim() });
        }}>Save measure</button>
      </>}>
      <label className="fl">Measure</label>
      <input type="text" placeholder="Commitments closed on time" value={f.name}
        onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">Note, optional</label>
      <input type="text" placeholder="How it is counted, or where it comes from" value={f.note}
        onChange={(e) => setF({ ...f, note: e.target.value })} />
      <p className="meta" style={{ marginTop: 8 }}>
        Something the organization already tracks. Values are recorded per period from Track.
      </p>
    </Modal>
  );
}

function SystemForm({ category, term, onSave, onClose, toast }) {
  const [name, setName] = useState(category?.name ?? '');
  return (
    <Modal title={category ? `Edit ${category.name}` : 'Add a system'} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => {
          if (!name.trim()) return toast('Give it a name.');
          onSave({ name: name.trim() });
        }}>Save system</button>
      </>}>
      <label className="fl">Name</label>
      <input type="text" value={name} onChange={(e) => setName(e.target.value)}
        placeholder="Performance reviews, compensation, offboarding" />
      <p className="meta" style={{ marginTop: 8 }}>
        {category ? `Renaming keeps every ${term.one} already applied to it.` : `Then apply ${term.many} to it from Practice, Systems.`}
      </p>
    </Modal>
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

function ValueForm({ value, term, categories = [], onSave, onClose, toast }) {
  const [f, setF] = useState({ name: value?.name ?? '', description: value?.description ?? '', category: value?.category ?? '' });
  return (
    <Modal title={value ? `Edit ${value.name}` : 'Add a value'} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={() => {
          if (!f.name.trim()) return toast('Name the value first.');
          onSave({ name: f.name.trim(), description: f.description.trim() });
        }}>Save value</button>
      </>}>
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">What it means here</label>
      <textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <p className="meta" style={{ marginTop: 8 }}>
        Attach it to {term.many} from each {term.one}'s edit form. A value with no {term.one} under it is a poster.
      </p>
    </Modal>
  );
}

/** Turns what the server reported into one plain sentence for the admin. */
export function welcomeMessage(who, welcome) {
  if (!welcome) return `${who} was added.`;
  if (welcome.sent) return `${who} was added, and the welcome email is on its way.`;
  if (welcome.reason === 'not requested') return `${who} was added. No welcome email was sent.`;
  return `${who} was added, but the welcome email did not go out: ${welcome.reason}`;
}

function AddPerson({ ctx, onClose, onDone, toast }) {
  const [f, setF] = useState({ email: '', name: '', role: 'member', password: '', sendWelcome: true, teamId: '' });
  const [teams, setTeams] = useState(ctx.teams);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!f.teamId) return toast('Choose a team, or create one from the list.');
    setBusy(true);
    try {
      const { teamId, ...rest } = f;
      const res = await createUser(ctx.org.id, rest);
      // The team is set right after the account exists, so the account
      // service needs no change.
      if (res?.id) await setMemberTeam(ctx.org.id, res.id, teamId);
      // Held a little longer when something went wrong, so it can be read.
      toast(welcomeMessage(f.name || f.email, res?.welcome), res?.welcome && !res.welcome.sent && res.welcome.reason !== 'not requested' ? 9000 : 3500);
      onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Add a person" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" onClick={save} disabled={busy}>{busy ? 'Adding…' : 'Add person'}</button>
      </>}>
      <p className="quiet">They join {ctx.org.name} and see only this organization's data.</p>
      <label className="fl">Email</label>
      <input type="text" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <label className="fl">Name</label>
      <input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <label className="fl">Role</label>
      <select className="field" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
        {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <p className="meta" style={{ marginTop: 6 }}>{ROLES.find((r) => r.id === f.role)?.can}</p>
      <label className="fl" htmlFor="newPersonTeam">Team</label>
      <TeamSelect teams={teams} value={f.teamId} id="newPersonTeam"
        onChange={(teamId) => setF({ ...f, teamId: teamId ?? '' })}
        onCreate={async (name) => {
          try {
            const t = await createTeam(ctx.org.id, name);
            setTeams([...teams, t].sort((a, b) => a.name.localeCompare(b.name)));
            setF({ ...f, teamId: t.id });
          } catch (e) { toast(e.message); }
        }} />
      <label className="fl">Starting password</label>
      <PasswordInput value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })}
        placeholder="At least eight characters" />
      <label className="checkrow">
        <input type="checkbox" checked={f.sendWelcome}
          onChange={(e) => setF({ ...f, sendWelcome: e.target.checked })} />
        <span>Send a welcome email when I save</span>
      </label>
      <p className="meta" style={{ marginTop: 4 }}>
        {f.sendWelcome
          ? 'It includes their email, this starting password, a link to the portal, and a short tour of each section.'
          : 'They will not be told. Send the starting password to them yourself.'}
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
          try { await resetUserPassword(member.user_id, pw); toast('Password reset.'); onClose(); }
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
 * Everything behind a person's star count: recognition and Value awards, each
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
        {recs} recognition{recs === 1 ? '' : 's'} and {awards} Value award{awards === 1 ? '' : 's'} received.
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
                    <b>{g.award?.name ?? 'Value award'}</b>
                    <small className="who2">
                      <Avatar person={findPerson(ctx.people, { id: g.granted_by, name: g.granted_by_name })} name={g.granted_by_name} size={14} />
                      Value award from {g.granted_by_name}{g.team_id ? ` · to the ${g.recipient_name} team` : ''}
                    </small>
                  </span>
                  <span className="w">{new Date(g.granted_at).toLocaleDateString()}</span>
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
                <span className="w">{new Date(r.created_at).toLocaleDateString()}</span>
              </button>
            );
          })}
        </div>
      ) : <div className="empty">Nothing yet.</div>}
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
    <Modal title={award ? 'Edit Value award' : 'New Value award'} onClose={onClose} wide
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
        <label className="checkrow">
          <input type="checkbox" checked={f.limited} onChange={(e) => setF({ ...f, limited: e.target.checked })} />
          <span>Limit how often each leader can give it</span>
        </label>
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
        <label className="checkrow">
          <input type="checkbox" checked={!f.active} onChange={(e) => setF({ ...f, active: !e.target.checked })} />
          <span>Retired: no longer given, but stays on every wall it is already on</span>
        </label>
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
      <label className="fl" htmlFor="pulseClose">Close a pulse round at</label>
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
        <p className="meta">The pulse starts once your {term.many} are written.</p>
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
