// My surveys: every result and survey the signed-in person owns, whatever organization they are in. Management (close,
// remove, share with the portal, export, movement) stays on each survey's own page, "History and settings".
import { supabase, rpc } from './client.js';
import { auth, authPanel, el, esc, frame, modal, header, PORTAL } from './core.js';
import { inviteForm } from './invite.js';
import { MINE } from './nav.js';
import { cards, inviteTitle, isLeader, KINDS, longDay, resultLine, takeInvite, holdInvite, trialSurvey } from './surveys.js';
import { checkLinks } from '../lib/teamChecks.js';
import { useCode } from '../landing/surveyCode.js';

const page = (kind, more) => `/checks?check=${kind}${more}`;
const teamResults = (s) => (isLeader(s.kind) ? page(s.kind, `&results=${encodeURIComponent(s.code)}`) : `/checks?results=${encodeURIComponent(s.code)}`);

export function startMine(root) {
  let painted = 0;
  const paint = async () => {
    const turn = ++painted;
    const u = auth.current();
    if (!u) {
      const { body } = frame(root, { here: 'mine', title: 'My surveys', sub: 'Sign in to see your results and the surveys you run.' });
      const box = el('<div class="save-box authbox" style="margin-top:0"></div>'); body.appendChild(box);
      authPanel(box, { modes: ['signin', 'create', 'reset'], mode: 'signin', check: 'culture' });
      return;
    }
    const main = el('<main class="fp chk-ms"><div class="ms-in"><h1>My surveys</h1><p class="ms-sub">Loading…</p></div></main>');
    root.innerHTML = ''; root.append(header('mine'), main);
    const inside = main.firstChild;
    let results; let surveys; let open;
    try {
      [results, surveys, open] = await Promise.all([
        supabase.from('check_results').select('id, kind, answers, taken_at').order('taken_at', { ascending: false }).then((x) => { if (x.error) throw new Error(x.error.message); return x.data; }),
        rpc('my_checks', { p_kind: null }),
        u.org ? rpc('my_team_checks', { p_org: u.org.id }).catch(() => []) : []
      ]);
    } catch (e) { inside.lastChild.textContent = `Your surveys didn’t load. ${e.message}`; return; }
    if (turn !== painted) return;
    inside.lastChild.textContent = u.hasOrg ? 'Surveys you take or start are yours, not your organization’s. Everything you save is here.' : 'Every survey you take or start is here.';

    const links = open?.length ? checkLinks(open).teams : [];
    links.forEach((t) => inside.appendChild(el(`<div class="ms-open"><p><b>${esc(t.team)}</b> has a survey open. Answer once.</p><a class="fp-btn gold" href="${esc(t.href)}">Take it</a></div>`)));

    const offer = u.hasOrg ? null : trialSurvey(surveys);
    const invite = (title, props) => modal(title, (b) => inviteForm(b, { ...props, onChange: () => { changed = true; } }));
    let changed = false;

    cards(results, surveys).forEach((c) => {
      const info = KINDS[c.kind];
      const line = c.latest ? resultLine(c.kind, c.latest.answers) : null;
      const card = el(`<section class="ms-card"><div><h2>${esc(info.name)}</h2><p>${line
        ? `${line.pill ? `<span class="ms-pill ${esc(line.tone)}">${esc(line.pill)}</span> ` : ''}${esc(line.text)} · ${esc(longDay(c.latest.taken_at))}`
        : `Not taken yet · ${info.questions} questions, about ${info.minutes} minutes`}</p></div>
        <div class="ms-btns">${c.latest
          ? `<a class="fp-btn" href="${page(c.kind, '&result=latest')}">See my result</a><button type="button" class="fp-btn" data-invite>${inviteTitle(c.kind)}</button>`
          : c.kind === 'team' ? '' : `<a class="fp-btn navy" href="${page(c.kind, '&start=1')}">Take it</a>`}</div></section>`);
      const b = card.querySelector('[data-invite]');
      if (b) b.onclick = () => invite(inviteTitle(c.kind), { kind: c.kind, answers: c.latest.answers });
      c.surveys.forEach((s) => {
        const ready = s.responses >= (s.small ? 1 : 3);
        const row = el(`<div class="ms-run"><p><b>${esc(s.label)}</b> · ${s.responses} ${s.responses === 1 ? 'person has' : 'people have'} answered, ${s.invites.length} invited${ready ? '' : s.closed ? '. Closed' : s.small ? '. Results show after 1' : '. Results show after 3'}</p>
          ${ready ? `<a class="fp-btn" href="${teamResults(s)}">${isLeader(s.kind) ? 'See how others rated me' : 'See the team result'}</a>` : s.closed ? '' : '<button type="button" class="fp-btn">Invite or remind</button>'}</div>`);
        const again = row.querySelector('button');
        if (again) again.onclick = () => invite('Invite or remind', { kind: s.kind, survey: s });
        card.appendChild(row);
      });
      if (c.latest || c.surveys.length) card.appendChild(el(`<a class="ms-more" href="${page(c.kind, '&account=1')}">History and settings</a>`));
      inside.appendChild(card);
      if (offer && offer.kind === c.kind) {
        card.classList.add('joined');
        const box = el(`<div class="ms-off"><div><b>Build your culture with ${esc(offer.label)}</b><p>${isLeader(c.kind) ? 'Brings the people you invited. Your result stays private.' : 'Brings this result and the people you invited into a portal.'} Free for 30 days, no card.</p></div><button type="button" class="fp-btn gold">Start a trial with this team</button></div>`);
        const go = box.querySelector('button');
        go.onclick = async () => { go.disabled = true; try { await rpc('check_carry', { p_code: offer.code }); window.location.assign(`${PORTAL}start`); } catch (e) { go.disabled = false; box.querySelector('p').textContent = e.message; } };
        inside.appendChild(box);
      }
    });

    const code = el(`<form class="ms-code fp-code" novalidate><label for="ms-code">Have a survey code? Rate your team or a leader.</label>
      <div class="fp-code-row"><input type="text" id="ms-code" placeholder="Survey code" autocomplete="off" autocapitalize="none" spellcheck="false" /><button class="fp-btn" type="submit">Use code</button></div><p class="fp-error" role="alert" hidden></p></form>`);
    code.onsubmit = async (e) => {
      e.preventDefault();
      const r = await useCode((c) => rpc('check_info', { p_code: c }), code.querySelector('input').value);
      if (r.go) return window.location.assign(r.go);
      const err = code.querySelector('.fp-error'); err.textContent = r.error; err.hidden = false;
    };
    inside.appendChild(code);

    // Someone who typed addresses, then made their account by email, finds them waiting.
    const held = takeInvite(u.email);
    if (held) { holdInvite(held); invite(inviteTitle(held.kind), { kind: held.kind, answers: held.answers }); }
    // Counts change in the window on top; they show when it closes.
    new MutationObserver((_, o) => { if (!document.querySelector('.hlg-modal-ov')) { if (!main.isConnected) o.disconnect(); else if (changed) { o.disconnect(); paint(); } } }).observe(document.body, { childList: true });
  };
  auth.onChange(paint);
  if (window.location.search !== '?account=1' && new URLSearchParams(window.location.search).get('check') === 'all') window.history.replaceState(null, '', MINE);
  paint();
}
