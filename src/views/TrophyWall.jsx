import React, { useEffect, useMemo, useState } from 'react';
import { grantAward, updateAwardGrant, lastEmailed } from '../lib/api.js';
import { Modal, N, Avatar, Who, findPerson, useToast, Emailed } from '../components/ui.jsx';
import PersonPicker from '../components/PersonPicker.jsx';
import {
  GoldStar, Crest, Seal, CairnDone, Medal, Scroll, Nodes, Converge, FluencyBadge, Lens
} from '../components/badges.jsx';
import { useBehaviorBadges, FluencyDetail } from '../components/badgeDetails.jsx';
import { FormButtons, FileEditor, formMode } from '../components/records.jsx';
import { DraftsPanel } from './RecordEditor.jsx';
import HomeBadges from './HomeBadges.jsx';
import {
  sessionRitualId, recentWeeks, botwStreak, cadenceOf, fullSet, cairnFor, gapClosed, weeklyEvents,
  executeAwards, PROMISE_MIN, PROMISE_PCT, ISSUES_MIN
} from '../lib/gamify.js';
import { labelsFor } from '../lib/itemCore.js';
import { fmtDay } from '../lib/dates.js';
import { PostForm, ShareRecord } from '../components/lazy.jsx';
import { Attachments } from '../components/Attachments.jsx';

const fmt = (iso) => fmtDay(iso);
/** A date as the YYYY-MM-DD a date picker uses, in the viewer's own time zone. */
const dayOf = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/**
 * What has been earned, for you, your team and the organization. The team
 * and organization tabs also show the home page's streak and practice cards
 * under Practice.
 */
export default function TrophyWall({ ctx }) {
  const { org, teams, myTeamId, canLead } = ctx;
  const team = teams.find((t) => t.id === myTeamId);
  const [scope, setScope] = useState('me');
  // How spread out the pulse was is only needed here.
  useEffect(() => { ctx.ensure?.('spread'); }, []);
  const [modal, setModal] = useState(null);
  const toast = useToast();

  return (
    <>
      <div className="dateline">Recognition, awards and badges</div>
      <div className="detailhead">
        <h1 className="pagetitle">Awards</h1>
        <div className="btnrow" style={{ marginTop: 0 }}>
          <button type="button" className="capadd" onClick={() => setModal({ kind: 'recognize' })}>+ Recognition</button>
          {canLead && (
            <button type="button" className="capadd" onClick={() => setModal({ kind: 'give' })}>+ Award</button>
          )}
        </div>
      </div>
      <p className="lede">What has been earned, and where the streaks stand.</p>
      <DraftsPanel ctx={ctx} kind="award" title="Your draft awards" />

      <div className="tabs">
        <button className="tab" aria-pressed={scope === 'me'} onClick={() => setScope('me')}>Me</button>
        <button className="tab" aria-pressed={scope === 'org'} onClick={() => setScope('org')}>{org.name}</button>
        {(ctx.myTeams ?? []).map((t) => (
          <button key={t.id} className="tab" aria-pressed={scope === 'team' && team?.id === t.id}
            onClick={() => { ctx.setViewTeam(t.id); setScope('team'); }}>{t.name}</button>
        ))}
      </div>

      {scope === 'me' ? <MyWall ctx={ctx} setModal={setModal} />
        : <GroupWall ctx={ctx} team={scope === 'team' ? team : null} setModal={setModal} />}

      {modal?.kind === 'give' && <GiveAward ctx={ctx} onClose={() => setModal(null)} />}
      {modal?.kind === 'recognize' && (
        <PostForm ctx={ctx} kind="recognition" onClose={() => setModal(null)} toast={toast}
          onDone={() => setModal(null)} />
      )}
      {modal?.kind === 'edit' && <GiveAward ctx={ctx} initial={modal.grant} onClose={() => setModal(null)} />}
      {modal?.kind === 'given' && <GivenList ctx={ctx} onClose={() => setModal(null)} />}
      {modal?.kind === 'fluency' && (
        <FluencyDetail ctx={ctx} behavior={modal.b} f={modal.f} onClose={() => setModal(null)} />
      )}
      {modal?.kind === 'info' && (
        <Modal title={modal.title} onClose={() => setModal(null)}
          footer={<button className="btn ghost" onClick={() => setModal(null)}>Close</button>}>
          <div className="badgehead">
            <span className="badgeart">{modal.art}</span>
            <span><span className="kicker2">{modal.kicker}</span><span className="badgestatus">{modal.status}</span></span>
          </div>
          <h4 className="fl">How it is earned</h4>
          <p className="badgehow">{modal.how}</p>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ pieces */

function Section({ title, children, always = false, after = null }) {
  const items = React.Children.toArray(children).filter(Boolean);
  if (!items.length && !always) return null;
  return (
    <section className="wallsection">
      <div className="sectionhead"><h2 className="small">{title}</h2></div>
      {items.length > 0 && <div className="tgrid">{items}</div>}
      {after}
    </section>
  );
}

function Trophy({ art, kicker, title, meta, onClick, files }) {
  const card = (
    <button className="tro" onClick={onClick}>
      <span className="art">{art}</span>
      <span>
        <span className="kick">{kicker}</span>
        <span className="ttl">{title}</span>
        <span className="tmeta">{meta}</span>
      </span>
    </button>
  );
  if (!files?.length) return card;
  // Files sit under the card, outside the button, so a video can play and a
  // picture can open without opening the award.
  return <div className="trowrap">{card}<div className="trofiles"><Attachments files={files} compact /></div></div>;
}

const valueNames = (ctx, award) =>
  (award?.valueIds ?? []).map((id) => ctx.values.find((v) => v.id === id)?.name).filter(Boolean);

function CrestTrophy({ ctx, g, setModal }) {
  const names = valueNames(ctx, g.award);
  return (
    <Trophy key={g.id}
      art={<Crest height={50} pips={Math.max(1, names.length)} />}
      kicker={`${g.is_example ? 'Example · ' : ''}${names.join(' · ') || 'Award'}`}
      title={g.award?.name ?? 'Award'}
      meta={<>Conferred on {g.recipient_name} by {g.granted_by_name} · {fmt(g.granted_at)}</>}
      files={g.attachments}
      onClick={() => ctx.openRecord('award', g.id)} />
  );
}

/* ---------------------------------------------------------------------- me */

function MyWall({ ctx, setModal }) {
  const { userId, grants, activity, behaviors, openRecord } = ctx;
  const badges = useBehaviorBadges(ctx);
  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));

  const myGrants = grants.filter((g) => (g.recipients ?? []).includes(userId) || g.recipient_user_id === userId);
  const stars = activity.recognitions.filter((r) => r.recipient_user_id && r.recipient_user_id === userId);
  const given = activity.recognitions.filter((r) => r.author_id === userId);
  const full = behaviors.filter((b) => badges.fluency[b.id]?.full);
  const ex = useMemo(() => executeAwards(ctx.items, { userId }), [ctx.items, userId]);
  const nothing = !myGrants.length && !stars.length && !given.length && !full.length
    && !ex.promise.earned && !ex.rocks.length && !ex.spoke.length;

  return (
    <>
      {nothing && (
        <div className="empty" style={{ marginTop: 20 }}>
          Nothing here yet. Recognition someone gives you lands here as a gold star.
        </div>
      )}
      <Section title="Awards">
        {myGrants.map((g) => <CrestTrophy key={g.id} ctx={ctx} g={g} setModal={setModal} />)}
      </Section>

      <Section title="Recognize">
        {stars.map((r) => {
          const b = byId[r.behavior_id];
          return (
            <Trophy key={r.id} art={<GoldStar size={40} />}
              kicker={b ? <><N n={b.number} /> {b.title}</> : 'Recognition'}
              title={r.title || 'Recognized'}
              meta={<span className="who2">
                <Avatar person={findPerson(ctx.people, { id: r.author_id, name: r.author_name })} name={r.author_name} size={16} />
                from {r.author_name} · {fmt(r.created_at)} · View detail
              </span>}
              onClick={() => openRecord('recognition', r.id)} />
          );
        })}
        {given.length > 0 && (
          <Trophy art={<Medal size={44}><Nodes size={22} /></Medal>} kicker="Recognizer"
            title={`${given.length} recognition${given.length === 1 ? '' : 's'} given`}
            meta="Recognition you gave to other people · View the list"
            onClick={() => setModal({ kind: 'given' })} />
        )}
      </Section>

      <ExecuteShelf ctx={ctx} ex={ex} whose="me" setModal={setModal} />

      <Section title="Name">
        {full.map((b) => {
          const f = badges.fluency[b.id];
          return (
            <Trophy key={b.id} art={<FluencyBadge f={f} size={44} />}
              kicker={<><N n={b.number} /> {b.title}</>} title="Fully Fluent"
              meta={f.fullBy === 'star' ? 'Earned by a gold star' : 'Earned by a shared story'}
              onClick={() => setModal({ kind: 'fluency', b, f })} />
          );
        })}
      </Section>
    </>
  );
}

/* --------------------------------------------------------- team and org */

function GroupWall({ ctx, team, setModal }) {
  const { org, rituals, activity, behaviors, grants, people } = ctx;
  const scope = team ? { kind: 'team', teamId: team.id } : { kind: 'org' };
  const name = team ? team.name : org.name;

  const d = useMemo(() => {
    const sessionId = sessionRitualId(rituals);
    const rw = recentWeeks(org);
    const cairn = activity.pulseStatus ? cairnFor(activity.pulseStatus) : null;
    return {
      rw,
      streak: botwStreak(activity.iterations, sessionId, scope, new Date(), cadenceOf(org)),
      set: fullSet(behaviors, activity.iterations, sessionId, scope),
      cairn,
      gap: cairn ? gapClosed(activity.pulseSpread ?? [], activity.pulseStatus.round) : { earned: false },
      events: weeklyEvents(activity.iterations, activity.recognitions, activity.stories, people, scope, Math.max(rw, 4)),
      // Given by this group, over the graph's weeks: who received it doesn't count here.
      given: weeklyEvents([], activity.recognitions.map((r) => ({ ...r, recipient_user_id: null })), [], people, scope, Math.max(rw, 4))
        .connection.reduce((a, b) => a + b, 0)
    };
  }, [org, rituals, activity, behaviors, people, scope.kind, scope.teamId]);

  const myGrants = team ? grants.filter((g) => g.team_id === team.id) : grants;
  const ex = useMemo(() => executeAwards(ctx.items, team ? { teamId: team.id } : {}), [ctx.items, team?.id]);
  const total = d.events.cadence.reduce((a, b) => a + b, 0) + d.events.connection.reduce((a, b) => a + b, 0);

  return (
    <>
      <Section title="Awards">
        {myGrants.map((g) => <CrestTrophy key={g.id} ctx={ctx} g={g} setModal={setModal} />)}
      </Section>

      <Section title="Recognize">
        {d.given > 0 && (
          <Trophy art={<Medal size={44}><Nodes size={22} /></Medal>} kicker="Recognizer"
            title={`${d.given} recognition${d.given === 1 ? '' : 's'} given`}
            meta={`By ${name} · last ${d.events.labels.length} weeks`}
            onClick={() => setModal({ kind: 'info', title: 'Recognitions given', kicker: 'Recognize',
              art: <Medal size={56}><Nodes size={28} /></Medal>,
              status: `${d.given} by ${name} in the last ${d.events.labels.length} weeks`,
              how: 'Every recognition one person gives another is counted here.' })} />
        )}
      </Section>

      <ExecuteShelf ctx={ctx} ex={ex} whose={name} setModal={setModal} />

      <Section title="Practice" always after={<HomeBadges ctx={ctx} fixed={team ? 'team' : 'org'} />}>
        {d.streak.seal.tier > 0 && (
          <Trophy art={<Seal size={50} months={d.streak.seal.months} tier={d.streak.seal.tier} />}
            kicker={`${ctx.term.One} of the Week`} title={d.streak.seal.name}
            meta={`${d.streak.count} consecutive ${d.streak.unit.many} for ${name}`}
            onClick={() => setModal({ kind: 'info', title: d.streak.seal.name, kicker: 'Practice Seal',
              art: <Seal size={64} months={d.streak.seal.months} tier={d.streak.seal.tier} />,
              status: `${d.streak.count} consecutive ${d.streak.unit.many} for ${name} · ${d.streak.seal.months} of 12 months`,
              how: `An unbroken run of ${d.streak.unit.many} with a discussion of the featured ${ctx.term.one} recorded. Seals come at one month, a quarter, a half year and a year of ${d.streak.unit.many}; each of the twelve notches is a month, so a full ring is a year. The ${d.streak.unit.one} in progress never breaks a run, and a missed ${d.streak.unit.one} starts it over.` })} />
        )}
      </Section>

      {!d.given && !d.set.earned && d.streak.seal.tier === 0 && !(d.cairn?.completed > 0) && !myGrants.length
        && !ex.promise.earned && !ex.rocks.length && !ex.issues.earned && (
        <div className="empty" style={{ marginTop: 20 }}>No awards or badges for {name} yet. Recognize someone on the team, or practice for a month without a gap to earn the first seal.</div>
      )}

      <section className="wallsection">
        <div className="sectionhead">
          <h2 className="small">Practice and recognition events</h2>
          <span className="note">Last {d.events.labels.length} weeks</span>
        </div>
        <div className="panel">
          <div className="bigstat" style={{ marginTop: 0 }}>
            <span className="n">{total}</span><span className="cap">events recorded by {name}</span>
          </div>
          <EventsChart events={d.events} />
        </div>
      </section>

      <Section title="Name">
        {d.set.earned && (
          <Trophy art={<Medal size={48} solid><Scroll size={24} /></Medal>} kicker={`All ${ctx.term.Many}`}
            title="The Full Set"
            meta={`All ${d.set.total} ${ctx.term.many} discussed and practiced · earned ${fmt(d.set.earnedAt)}`}
            onClick={() => setModal({ kind: 'info', title: 'The Full Set', kicker: `Name · all ${ctx.term.many}`,
              art: <Medal size={56} solid><Scroll size={28} /></Medal>,
              status: `${name} · earned ${fmt(d.set.earnedAt)}`,
              how: `Every active ${ctx.term.one} has been discussed as ${ctx.term.One} of the Week and practiced through a ritual or a system at least once. It is earned on the day the last one was completed.` })} />
        )}
      </Section>

      <Section title="Survey">
        {d.cairn?.completed > 0 && (
          <Trophy art={<CairnDone size={44} rounds={d.cairn.completed} />} kicker="Survey progress"
            title={d.cairn.completed === 1 ? 'First survey round complete' : `${d.cairn.completed} survey rounds complete`}
            meta={`${d.cairn.done} of ${d.cairn.target} people finished toward the next`}
            onClick={() => setModal({ kind: 'info', title: 'Survey progress', kicker: 'Survey',
              art: <CairnDone size={56} rounds={d.cairn.completed} />,
              status: `${d.cairn.completed} round${d.cairn.completed === 1 ? '' : 's'} complete · round ${d.cairn.round} under way`,
              how: `A survey round is complete when ${d.cairn.pct}% of the organization's active members have each rated every ${ctx.term.one}, or when an admin closes it. The cairn on the home page fills from the bottom as people finish; each finished round adds one to the number on the base stone.` })} />
        )}
        {!team && d.gap.earned && (
          <Trophy art={<Medal size={44} solid><Converge size={22} /></Medal>} kicker="Trust view"
            title="Gap Closed" meta={`Spread narrowed from ${d.gap.from.toFixed(1)} to ${d.gap.to.toFixed(1)} in round ${d.gap.round}`}
            onClick={() => setModal({ kind: 'info', title: 'Gap Closed', kicker: 'Survey · trust view',
              art: <Medal size={56} solid><Converge size={28} /></Medal>,
              status: `Average spread ${d.gap.from.toFixed(1)} → ${d.gap.to.toFixed(1)}, round ${d.gap.round}`,
              how: `The distance between the highest and lowest survey scores narrowed from one finished round to the next. Spread is the signal: a narrowing gap means people are experiencing the ${ctx.term.many} more alike.` })} />
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------- execute */

/** Execute awards for you, a team or the org, over the last quarter. */
function ExecuteShelf({ ctx, ex, whose, setModal }) {
  const L = labelsFor(ctx.org);
  const me = whose === 'me';
  const pct = Math.round(ex.promise.rate * 100);
  const art = (size, solid = true) => <Medal size={size} solid={solid}><Lens size={size / 2} /></Medal>;
  const info = (title, status, how) => setModal({ kind: 'info', title, kicker: 'Execute', art: art(56), status, how });
  return (
    <Section title="Execute">
      {ex.promise.earned && (
        <Trophy art={art(44)} kicker={L.commitment.many} title="Promise Kept"
          meta={`${ex.promise.kept} of ${ex.promise.total} kept on time (${pct}%) · last ${ex.days} days`}
          onClick={() => info('Promise Kept', `${me ? 'You' : whose} · ${ex.promise.kept} of ${ex.promise.total} kept, ${pct}%`,
            `At least ${PROMISE_MIN} ${L.commitment.many.toLowerCase()} closed in the last ${ex.days} days, and ${Math.round(PROMISE_PCT * 100)}% of them done by their due date. A due date moved before it passed still counts as kept; done late, or moved after it passed, does not.`)} />
      )}
      {ex.rocks.map((r) => (
        <Trophy key={r.id} art={art(44)} kicker={`${L.rock.one} delivered`} title={r.title}
          meta={`Done ${fmt(r.closed_at)} · View detail`}
          onClick={() => window.dispatchEvent(new CustomEvent('cp-item', { detail: { id: r.id } }))} />
      ))}
      {ex.issues.earned && (
        <Trophy art={art(44)} kicker={L.issue.many} title={`${ex.issues.count} ${L.issue.many.toLowerCase()} solved`}
          meta={`Last ${ex.days} days`}
          onClick={() => info(`${L.issue.many} Solved`, `${whose} · ${ex.issues.count} solved`,
            `At least ${ISSUES_MIN} ${L.issue.many.toLowerCase()} solved in the last ${ex.days} days. Solving them, not just discussing them, is how the work keeps moving.`)} />
      )}
      {me && ex.spoke.length > 0 && (
        <Trophy art={art(44, false)} kicker={`${L.issue.many} you raised`} title="Spoke Up"
          meta={`${ex.spoke.length} you raised ${ex.spoke.length === 1 ? 'was' : 'were'} solved · last ${ex.days} days`}
          onClick={() => info('Spoke Up', `${ex.spoke.length} solved: ${ex.spoke.map((i) => i.title).join('; ')}`,
            `You raised ${aOrSome(ex.spoke.length, L.issue.one.toLowerCase())} that was later solved, whoever solved it. Naming a problem early is what lets a team fix it.`)} />
      )}
    </Section>
  );
}

const aOrSome = (n, word) => (n === 1 ? `an ${word}`.replace(/^an ([^aeiou])/i, 'a $1') : `${n} ${word}s`);

/** Grouped bars, one pair per week, drawn to one scale with labelled gridlines. */
function EventsChart({ events }) {
  const W = 640, H = 190, L = 34, R = 10, T = 14, B = 30;
  const max = Math.max(1, ...events.cadence, ...events.connection);
  const step = max <= 6 ? 2 : max <= 15 ? 5 : 10;
  const top = Math.ceil(max / step) * step;
  const pw = W - L - R, ph = H - T - B, gw = pw / events.labels.length, bw = Math.min(24, gw / 3.2);
  const y = (v) => T + ph - (v / top) * ph;
  const ticks = [];
  for (let g = 0; g <= top; g += step) ticks.push(g);
  return (
    <>
      <div className="chartwrap">
        <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Practice and recognition events per week">
          {ticks.map((g) => (
            <g key={g}>
              <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke="var(--line)" strokeWidth="1" />
              <text x={L - 7} y={y(g) + 4} textAnchor="end" fontSize="9.5" fill="var(--muted)" fontFamily="Archivo, sans-serif">{g}</text>
            </g>
          ))}
          {events.labels.map((lab, i) => {
            const cx = L + gw * i + gw / 2;
            return (
              <g key={lab}>
                <rect x={cx - bw - 2} y={y(events.cadence[i])} width={bw} height={Math.max(1, ph - (y(events.cadence[i]) - T))} rx="2" fill="var(--spruce)" />
                <rect x={cx + 2} y={y(events.connection[i])} width={bw} height={Math.max(1, ph - (y(events.connection[i]) - T))} rx="2" fill="var(--gold-bright)" />
                <text x={cx} y={H - 9} textAnchor="middle" fontSize="9.5" fill="var(--muted)" fontFamily="Archivo, sans-serif">{lab}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="legend">
        <span><b style={{ background: 'var(--spruce)' }} />Practice: rituals and systems recorded</span>
        <span><b style={{ background: 'var(--gold-bright)' }} />Recognize: recognition and stories</span>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ modals */

/** An award's own content, inside the record shell. */
export function AwardBody({ ctx, grant }) {
  const names = valueNames(ctx, grant.award);
  const recipient = grant.recipient_user_id ? findPerson(ctx.people, { id: grant.recipient_user_id }) : null;
  return (
    <>
      <div className="badgehead">
        <span className="badgeart"><Crest height={64} pips={Math.max(1, names.length)} /></span>
        <span>
          <span className="kicker2">{names.join(' · ')}</span>
          <span className="badgestatus">
            {grant.team_id ? `Conferred on the ${grant.recipient_name} team` : <Who person={recipient} name={grant.recipient_name} size={22} />}
          </span>
        </span>
      </div>
      <p className="recordbody">{grant.citation}</p>
      <Attachments files={grant.attachments ?? []} />
      {grant.award?.description && <p className="meta">{grant.award.description}</p>}
    </>
  );
}

/** Email an award, with when it last went. */
export function AwardEmail({ ctx, grant }) {
  const [sharing, setSharing] = useState(false);
  const [emailed, setEmailed] = useState(null);
  useEffect(() => { lastEmailed('award', grant.id).then(setEmailed).catch(() => {}); }, [grant.id, sharing]);
  const toast = useToast();
  const names = valueNames(ctx, grant.award);
  return (
    <>
      {emailed && <Emailed at={emailed.sent_at} n={emailed.recipients} />}
      <button className="btn ghost small" onClick={() => setSharing(true)}>Email it</button>
      {sharing && (
        <ShareRecord ctx={ctx} kind="award" id={grant.id} onClose={() => setSharing(false)} toast={toast}
          summary={<div className="badgehead">
            <span className="badgeart"><Crest height={44} pips={Math.max(1, names.length)} /></span>
            <span><span className="kicker2">{names.join(' · ')}</span>
              <span className="badgestatus">{grant.award?.name} for {grant.recipient_name}</span></span>
          </div>} />
      )}
    </>
  );
}

function GivenList({ ctx, onClose }) {
  const { userId, activity, behaviors } = ctx;
  const byId = Object.fromEntries(behaviors.map((b) => [b.id, b]));
  const given = activity.recognitions.filter((r) => r.author_id === userId);
  return (
    <Modal title="Recognition you gave" onClose={onClose} wide
      footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <div className="runlist">
        {given.map((r) => {
          const b = byId[r.behavior_id];
          return (
            <button key={r.id} className="runrow" onClick={() => { onClose(); ctx.openRecord('recognition', r.id); }}>
              <Avatar person={findPerson(ctx.people, { id: r.recipient_user_id, name: r.recipient })} name={r.recipient} size={22} />
              <span>
                <b>{r.title || r.recipient}</b>
                <small>{r.recipient}{b ? <> · <N n={b.number} /> {b.title}</> : ''}</small>
              </span>
              <span className="w">{fmt(r.created_at)}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

/**
 * A leader confers a named award on a person or a team. The award's
 * own rules decide which, and how many a leader may give per period; the
 * database enforces both.
 */
export function GiveAward({ ctx, initial = null, seed = null, onClose, onDone }) {
  const { org, awardTypes, people, teams, userId, reload } = ctx;
  const mode = formMode(initial);
  const active = awardTypes.filter((a) => a.active !== false || a.id === initial?.award_type_id);
  const [f, setF] = useState(initial
    ? { awardId: initial.award_type_id, to: initial.team_id ? 'team' : 'member', recipientId: initial.recipient_user_id ?? '', teamId: initial.team_id ?? '', citation: initial.citation ?? '', files: [], date: dayOf(initial.granted_at) }
    : { awardId: active[0]?.id ?? '', to: 'member', recipientId: seed?.recipientId ?? '', teamId: '', citation: seed?.citation ?? '', files: [] });
  const [removeIds, setRemoveIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const award = active.find((a) => a.id === f.awardId) ?? initial?.award;
  const kinds = !award ? [] : award.grantable_to === 'both' ? ['member', 'team'] : [award.grantable_to];
  const to = kinds.includes(f.to) ? f.to : kinds[0];
  const members = people.filter((p) => p.in_org !== false && p.user_id !== userId)
    .slice().sort((a, b) => (a.display_name ?? '').localeCompare(b.display_name ?? ''));
  const names = valueNames(ctx, award);

  const finish = async (message) => {
    toast(message);
    await reload();
    (onDone ?? onClose)();
  };

  async function save(asDraft) {
    if (initial) {
      if (!f.citation.trim()) return toast('Write the citation: what they did.');
      if (!f.date) return toast('Pick the date the award was given.');
      if (f.date > dayOf(new Date())) return toast('An award date cannot be in the future.');
      setBusy(true);
      try {
        // Only a changed date is sent; noon keeps the day the same in any time zone.
        const dateChanged = f.date !== dayOf(initial.granted_at);
        await updateAwardGrant(initial.id, {
          citation: f.citation, isDraft: mode === 'published' ? undefined : asDraft,
          grantedAt: dateChanged ? new Date(`${f.date}T12:00:00`).toISOString() : undefined,
          addFiles: f.files, removeFileIds: removeIds
        });
        await finish(mode === 'published' ? 'Changes saved.' : asDraft ? 'Saved as a draft. Publish it from your top account dropdown.'
          : `${award?.name ?? 'The award'} conferred on ${initial.recipient_name}.`);
      } catch (e) { toast(e.message); } finally { setBusy(false); }
      return;
    }
    if (!award) return toast('Choose an award.');
    if (to === 'member' && !f.recipientId) return toast('Choose who receives it.');
    if (to === 'team' && !f.teamId) return toast('Choose the team.');
    if (!f.citation.trim()) return toast('Write the citation: what they did.');
    setBusy(true);
    try {
      const recipientName = to === 'team'
        ? teams.find((t) => t.id === f.teamId)?.name
        : members.find((p) => p.user_id === f.recipientId)?.display_name;
      await grantAward(org.id, {
        awardTypeId: award.id, citation: f.citation, recipientName, files: f.files, isDraft: asDraft,
        recipientUserId: to === 'member' ? f.recipientId : null, teamId: to === 'team' ? f.teamId : null, from: seed?.from
      });
      await finish(asDraft
        ? 'Saved as a draft. Publish it from your top account dropdown.'
        : `${award.name} conferred on ${recipientName}.`);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  if (initial) {
    const names0 = valueNames(ctx, award);
    return (
      <Modal title={mode === 'draft' ? 'Draft award' : 'Edit award'} onClose={onClose} wide
        footer={<FormButtons mode={mode} busy={busy} onCancel={onClose} onSave={save} publishLabel="Confer the award" />}>
        {initial.granted_by !== userId && (
          <p className="notice">You are editing an award {initial.granted_by_name} gave.</p>
        )}
        <div className="badgehead">
          <span className="badgeart"><Crest height={46} pips={Math.max(1, names0.length)} /></span>
          <span>
            <span className="kicker2">{names0.join(' · ')}</span>
            <span className="badgestatus">{award?.name ?? 'Award'} for {initial.recipient_name}</span>
          </span>
        </div>
        <p className="meta">The award and who receives it stay as they are. To change either, delete this one and give a new one.</p>
        <label className="fl" htmlFor="awardDate">Date given</label>
        <input id="awardDate" type="date" className="field" style={{ maxWidth: 220 }} value={f.date}
          max={dayOf(new Date())} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <label className="fl">Citation: what they did</label>
        <textarea rows={4} value={f.citation} onChange={(e) => setF({ ...f, citation: e.target.value })} />
        <FileEditor id="awardFiles" existing={initial.attachments ?? []} removeIds={removeIds} setRemoveIds={setRemoveIds}
          files={f.files} setFiles={(files) => setF({ ...f, files })} />
      </Modal>
    );
  }

  if (!active.length) {
    return (
      <Modal title="Give an award" onClose={onClose}
        footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
        <div className="empty">No awards are set up yet. An admin creates them in Admin, under Awards.</div>
      </Modal>
    );
  }

  return (
    <Modal title="Give an award" onClose={onClose} wide
      footer={<FormButtons mode="new" busy={busy} onCancel={onClose} onSave={save} publishLabel="Confer the award" />}>
      <label className="fl">Award</label>
      <select className="field" value={f.awardId} onChange={(e) => setF({ ...f, awardId: e.target.value })}>
        {active.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      {award && (
        <div className="badgehead" style={{ marginTop: 10 }}>
          <span className="badgeart"><Crest height={46} pips={Math.max(1, names.length)} /></span>
          <span>
            <span className="kicker2">{names.join(' · ')}</span>
            <span className="meta">
              {award.description}
              {award.grant_cap ? ` Each leader can give ${award.grant_cap} per ${award.cap_period}.` : ''}
            </span>
          </span>
        </div>
      )}

      {kinds.length > 1 && (
        <div className="tagrow" style={{ marginTop: 12 }}>
          <button className="pill" aria-pressed={to === 'member'} onClick={() => setF({ ...f, to: 'member' })}>To a person</button>
          <button className="pill" aria-pressed={to === 'team'} onClick={() => setF({ ...f, to: 'team' })}>To a team</button>
        </div>
      )}
      {to === 'member' ? (
        <>
          <label className="fl">Who receives it</label>
          <PersonPicker ctx={ctx} people={members} value={f.recipientId} onChange={(v) => setF({ ...f, recipientId: v })}
            label="Who receives it" placeholder="Find a person…" />
        </>
      ) : (
        <>
          <label className="fl">Which team</label>
          <select className="field" value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value })}>
            <option value="">Choose a team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <p className="meta" style={{ marginTop: 6 }}>Everyone on the team today gets it on their own wall, and keeps it if they move teams.</p>
        </>
      )}
      <label className="fl">Citation: what they did</label>
      <textarea rows={4} value={f.citation} onChange={(e) => setF({ ...f, citation: e.target.value })}
        placeholder="A season of doing the right thing when nobody was checking" />
      <FileEditor id="awardFiles" existing={[]} removeIds={removeIds} setRemoveIds={setRemoveIds}
        files={f.files} setFiles={(files) => setF({ ...f, files })} />
      <p className="meta" style={{ marginTop: 10 }}>A draft waits for you here and does not count toward your limit until it is published.</p>
    </Modal>
  );
}
