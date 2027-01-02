// The invite form: under a result, and from My surveys. It makes the survey when first needed and sends through the
// same invitation path as before, with its limits.
import { supabase, rpc, call } from './client.js';
import { auth, authPanel, el, esc, modal, CHECK_URL } from './core.js';
import { autoCode, autoName, holdInvite, isLeader, longDay, makeEnsure, parseEmails, resultLine, surveyFor, takeInvite } from './surveys.js';

const list = (kind) => rpc('my_checks', { p_kind: kind });
async function create(kind, answers, { label, code, team } = {}) {
  const name = label?.trim() || autoName(kind);
  const make = (c) => rpc('check_create', { p_label: name, p_code: c, p_base: answers, p_team: team || null, p_kind: kind });
  try { return await make(code?.trim() || autoCode(name)); } catch (e) {
    if (code?.trim() || !/already in use/.test(e.message)) throw e;
    return make(autoCode(name));
  }
}
const ensure = makeEnsure({ list, create });
const busy = new Set();   // sends under way, by survey result, so a redrawn form can't send again
const said = new Map();   // what was last said for each, so a redrawn form still says it
// Send or Copy pressed while signed out: it goes on only if they sign in through the window that press opened.
let waiting = null;

export const surveyLink = (kind, code) => { const at = CHECK_URL[kind] ?? '/checks'; return `${window.location.origin}${at}${at.includes('?') ? '&' : '?'}code=${encodeURIComponent(code)}`; };

const WHO = 'Ask people who have seen you at work in the last three months: people you manage, your peers, your manager, and others on your team. Invite a mix. We don’t ask who they are, so you see everyone’s answers together.';

/**
 * kind, and either answers (the result others are compared with) or survey (one already made, from My surveys).
 * keep() holds the result for someone creating an account. onChange() after anything is made or sent.
 */
export function inviteForm(host, { kind, answers, survey = null, keep = null, onChange, heading = true }) {
  const leader = isLeader(kind);
  const box = el(`<div class="hlg-invite">
    <p class="hlg-invite-why">${survey?.small ? 'They answer without names. Fewer than 3 people were asked, so you see the result as soon as one person answers.' : leader ? 'They answer without names. You see how they rate you once 3 people have. Where fewer than 3 people are asked, as soon as one does.' : 'They answer without names. You see the team result once 3 people have. Where fewer than 3 people are asked, as soon as one does.'}</p>
    ${leader && heading ? `<p class="hlg-invite-why"><b>Who should rate you?</b> ${WHO}</p>` : ''}
    <div class="hlg-counts" hidden></div>
    <label>Email addresses, separated by commas<textarea rows="2" autocomplete="off"></textarea></label>
    <div class="hlg-invite-acts"><button type="button" class="btn btn-p" data-a="send">Send invitations</button><button type="button" class="btn btn-ghost" data-a="copy">Copy a link instead</button>
      ${survey ? '<button type="button" class="btn btn-ghost" data-a="remind" hidden>Remind people who haven’t answered</button>' : '<button type="button" class="btn-link" data-a="options" aria-expanded="false">Options</button>'}</div>
    <div class="hlg-invite-opts" hidden></div>
    <p class="hlg-invite-msg" role="status"></p><input class="hlg-invite-link" readonly aria-label="Survey link" hidden /></div>`);
  host.appendChild(box);
  const $ = (s) => box.querySelector(s);
  const area = $('textarea'); const msg = $('.hlg-invite-msg'); const opts = $('.hlg-invite-opts');
  const key = survey?.code ?? `${kind}:${answers.join('')}`;
  const show = ([text, bad]) => { msg.textContent = text; msg.classList.toggle('bad', !!bad); };
  const say = (text, bad) => { said.set(key, [text, bad]); show([text, bad]); box.ownerDocument.querySelectorAll(`[data-invite="${key}"] .hlg-invite-msg`).forEach((m) => { m.textContent = text; m.classList.toggle('bad', !!bad); }); };
  box.dataset.invite = key;
  let state = survey;

  function counts() {
    if (!state) return;
    const c = $('.hlg-counts'); c.hidden = false;
    c.innerHTML = `<b>${esc(state.label)}</b> · ${state.responses} answered${state.invites.length ? `, ${state.invites.length} invited` : ''}${state.closed ? ' · closed' : ''}`;
    const r = $('[data-a=remind]'); if (r) r.hidden = state.closed || state.invites.length - state.responded <= 0;
  }

  const chosen = () => {
    const base = opts.querySelector('[name=base]');
    return { answers: base?.value ? base.value.split('').map(Number) : answers, label: opts.querySelector('[name=label]')?.value, code: opts.querySelector('[name=code]')?.value, team: opts.querySelector('[name=team]')?.value };
  };
  const theSurvey = async () => {
    if (survey) return state;
    const o = chosen();
    state = await ensure(kind, o.answers, o);
    counts(); onChange?.();
    return state;
  };

  function needAccount(then) {
    modal('Sign in or create a free account', (b, close) => {
      waiting = { key, then, emails: area.value, window: b };
      authPanel(b, {
        modes: ['create', 'signin', 'reset'], mode: 'create', check: kind, keep, onDone: close,
        // Signing up finishes by email, perhaps in another tab: the addresses wait for that account only.
        onSent: (email) => holdInvite({ kind, answers, emails: area.value, to: email.toLowerCase() })
      });
    });
  }

  /** Runs one thing at a time, and says what went wrong under the buttons. */
  async function work(button, label, fn) {
    if (busy.has(key)) return;
    busy.add(key);
    const was = button.textContent; button.disabled = true; button.textContent = label; say('');
    try { await fn(); } catch (e) { say(e.message, true); } finally { busy.delete(key); button.disabled = false; button.textContent = was; }
  }

  const send = () => {
    const p = parseEmails(area.value);
    if (!p.valid.length) return say('Enter at least one email address.', true);
    if (!auth.current()) return needAccount('send');
    return work($('[data-a=send]'), 'Sending…', async () => {
      const s = await theSurvey();
      const r = await call('checks', { action: 'invite', code: s.code, emails: p.valid });
      state = { ...r.state, label: r.state.label ?? s.label }; counts(); onChange?.();
      const left = [...(r.skipped ?? []), ...p.invalid];
      area.value = left.join(', ');
      say([r.sent || !r.reason ? `Sent ${r.sent} invitation${r.sent === 1 ? '' : 's'}.` : '', left.length ? `Not sent: ${left.join(', ')}.` : '',
        r.optedOut ? `${r.optedOut} have portal emails turned off. Send them the link yourself.` : '', r.reason ?? ''].filter(Boolean).join(' '), !r.sent && !!r.reason);
    });
  };
  const copy = () => {
    if (!auth.current()) return needAccount('copy');
    return work($('[data-a=copy]'), 'Copying…', async () => {
      const link = surveyLink(kind, (await theSurvey()).code);
      const show = $('.hlg-invite-link'); show.value = link; show.hidden = false;
      try { await navigator.clipboard.writeText(link); say('Link copied. Answers through it are combined.'); } catch { show.select(); say('Copy this link. Answers through it are combined.'); }
    });
  };
  $('[data-a=send]').onclick = send;
  $('[data-a=copy]').onclick = copy;
  const remind = $('[data-a=remind]');
  if (remind) remind.onclick = () => work(remind, 'Sending…', async () => {
    const r = await call('checks', { action: 'remind', code: state.code });
    state = { ...r.state, label: state.label }; counts(); say(`Sent ${r.count} reminder${r.count === 1 ? '' : 's'}.`);
  });

  const options = $('[data-a=options]');
  if (options) options.onclick = async () => {
    opts.hidden = !opts.hidden; options.setAttribute('aria-expanded', String(!opts.hidden));
    if (opts.childElementCount) return;
    const u = auth.current();
    const old = `${window.location.origin}${CHECK_URL[kind]}`;
    opts.innerHTML = `${u ? '<label>Name<input name="label" maxlength="80" /></label><label>Code<input name="code" maxlength="60" /></label><label data-base>Compare with your result from<select name="base"></select></label>' : '<p>Sign in to choose a name and code.</p>'}
      <p>A plain link to the survey. Each person sees only their own result, so answers are not combined. <button type="button" class="btn-link" data-a="old">Copy it</button></p>`;
    opts.querySelector('[data-a=old]').onclick = async () => { try { await navigator.clipboard.writeText(old); say('Link copied.'); } catch { say(old); } };
    if (!u) return;
    const name = opts.querySelector('[name=label]'); const code = opts.querySelector('[name=code]');
    name.value = autoName(kind); code.placeholder = autoCode(name.value).replace(/-.{4}$/, '-…');
    try {
      const [saved, surveys, teams] = await Promise.all([
        supabase.from('check_results').select('answers, taken_at').eq('kind', kind).order('taken_at', { ascending: false }).then((x) => x.data ?? []),
        list(kind), !leader && u.org ? supabase.from('teams').select('id, name, is_example').eq('org_id', u.org.id).order('name').then((x) => (x.data ?? []).filter((t) => !t.is_example)) : []]);
      const all = [{ answers, taken_at: Date.now() }, ...saved.filter((r) => r.answers.join('') !== answers.join(''))];
      opts.querySelector('[name=base]').innerHTML = all.map((r, i) => `<option value="${r.answers.join('')}">${i ? esc(longDay(r.taken_at)) : 'This result'} · ${esc(resultLine(kind, r.answers).text)}</option>`).join('');
      if (teams.length) opts.querySelector('[data-base]').insertAdjacentHTML('afterend', `<label>Team in the ${esc(u.org.name)} portal<select name="team"><option value="">None. Keep it out of the portal</option>${teams.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></label>`);
      const made = surveyFor(surveys, kind, answers);
      if (made) { state = made; counts(); opts.querySelectorAll('input, select').forEach((i) => { i.closest('label').hidden = i.name !== 'base'; }); }
    } catch (e) { say(e.message, true); }
  };

  counts();
  if (said.has(key)) show(said.get(key));
  if (!auth.current() || survey) return;
  if (waiting?.key === key && waiting.window.isConnected) {
    const { then, emails } = waiting; waiting = null;
    area.value = emails;
    if (then === 'send') send(); else copy();
    return;
  }
  // Addresses typed before making an account come back; Send is still theirs to press.
  const p = takeInvite(auth.current().email, kind);
  if (p) { area.value = p.emails; answers = p.answers ?? answers; say('Your addresses are here. Press Send invitations when ready.'); }
}
