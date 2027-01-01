// The filled buttons in every email take the organization's highlight color,
// or the landing page's navy when it has none. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { env, root, db, mail, world, rpcs, sent, load } from './email-world.mjs';
import { buttonColors, colorOr, contrast, ownColor, textOn, START } from '../supabase/functions/_shared/button.js';
import { welcomeMail } from '../supabase/functions/_shared/welcome.js';
import { confirmMail, renderConfirm } from '../supabase/functions/_shared/confirm-mail.js';

env.CRON_SECRET = 'c';
const fn = await load('rhythm-emails/index.ts', ['asyncMails', 'recapMails', 'runRhythm', 'brief', 'reminders', 'digest', 'commentNotice', 'ideasInvite', 'captureNotice', 'decidedMails', 'aboutReady', 'deliver']);
const send = await load('_shared/send.ts');
const billing = await load('_shared/email.ts');
const accounts = await load('_shared/accounts.ts');

const BLUE = '#1f3a93', SUN = '#ffd166';
const OLD = /background(-color)?:\s*#(3F5951|1F75AE|0B4F8A)\b|bgcolor="#(3F5951|1F75AE|0B4F8A)"/i;

/** Every filled button (a link, or its cell, with a background) is in these colors. */
function filled(html, accent, at_least = 1) {
  const c = buttonColors(accent);
  const found = [...html.matchAll(/<a\b[^>]*style="([^"]*)"/g)].map((m) => m[1]).filter((s) => /(^|;)background:(?!#fff\b)/i.test(s));
  const cells = [...html.matchAll(/class="cm-btn"[^>]*style="([^"]*)"><a\b[^>]*style="([^"]*)"/g)];
  assert.ok(found.length + cells.length >= at_least, 'a filled button');
  for (const s of found) {
    assert.ok(s.includes(`background:${c.fill}`), s);
    assert.ok(s.includes(`color:${c.text}`), s);
  }
  for (const [, cell, a] of cells) { assert.ok(cell.includes(`background:${c.fill}`)); assert.ok(a.includes(`color:${c.text}`)); }
  assert.doesNotMatch(html, OLD);
}

test('the color: the organization’s own, else the landing page’s navy', () => {
  assert.deepEqual(buttonColors(BLUE), { fill: BLUE, text: '#fff' });
  assert.deepEqual(buttonColors(SUN), { fill: SUN, text: '#111614' });
  // A saved bronze was chosen by someone, like any other color.
  for (const own of ['#9C7A3C', '#9c7a3c']) assert.equal(buttonColors(own).fill, own);
  const navy = { fill: '#278ED1', text: '#fff' };
  for (const none of [null, undefined, '', '  ', 'red', '#fff', '#12345g', '1f3a93', '#1f3a93;x:y', '"><script>']) assert.deepEqual(buttonColors(none), navy, String(none));
  assert.equal(ownColor('#0e3a52'), null);
  assert.equal(ownColor('#278ed1'), null);
  assert.equal(ownColor(BLUE), BLUE);
  assert.equal(colorOr(null), START);
  // The landing page's button, and the portal's rule for words on a color.
  const css = readFileSync(`${root}../../src/landing/front-pages.css`, 'utf8');
  assert.match(css, /--hlg-fill:#278ED1;/);
  // One rule for the portal and the emails: white on the starting blue, and whichever reads better on any other.
  assert.equal(textOn(START), '#fff');
  assert.equal(textOn(SUN), '#111614');
  assert.match(readFileSync(`${root}../../src/App.jsx`, 'utf8'), /import \{[^}]*textOn[^}]*\} from '[^']*button\.js'/);
});

const PEOPLE = (org_id) => [
  { org_id, user_id: 'u-jon', display_name: 'Jon Smith', email: 'jon@x.test', inactive: false },
  { org_id, user_id: 'u-ann', display_name: 'Ann Lee', email: 'ann@x.test', inactive: false, reminders: true }
];
const orgOf = (id, accent) => ({ id, name: id, accent, digest_enabled: true, execute_enabled: true, rhythms_enabled: true });
const rhythm = { id: 'r-1', org_id: 'o', name: 'Weekly', audience: 'people' };
const run = { id: 'it-1', org_id: 'o', rhythm_id: 'r-1', recorded_by: 'u-jon', async_until: '2027-01-08T23:00:00Z', live_invites: ['u-ann'], status: 'open' };
const item = { id: 'i-1', org_id: 'o', kind: 'issue', title: 'Parking', owner_id: 'u-jon', state: 'open' };
const about = { ...run, rhythm_id: null, about_id: 'i-1', about_kind: 'item' };

/** Every email rhythm-emails makes with a button, as sent. */
async function portalMails(accent) {
  const org = orgOf('o', accent);
  const base = { organizations: [org], memberships: PEOPLE('o'), rhythms: [rhythm], rhythm_people: [{ rhythm_id: 'r-1', user_id: 'u-ann' }] };
  const all = [];
  const take = async (name, tables, make) => {
    world({ ...base, ...tables });
    rpcs.get_record = () => ({ title: 'Parking', by: [{ id: 'u-ann' }], for: [], comments: [] });
    rpcs.review_answered = () => ['u-ann'];
    const mails = await make();
    if (mails) await fn.deliver(mails);
    assert.ok(sent().length, name);
    all.push(...sent().map((m) => ({ name, html: m.html })));
  };
  await take('session to answer', {}, async () => (await fn.asyncMails(run, org, {})).mails);
  await take('session reminder', {}, async () => (await fn.asyncMails(run, org, { reminder: true })).mails);
  await take('review', { culture_reviews: [{ iteration_id: 'it-1' }] }, async () => (await fn.asyncMails(run, org, {})).mails);
  await take('recap', {}, () => fn.recapMails(org, 'it-1', {}));
  await take('meeting', { rituals: [{ id: 'x', name: 'Talk', title: 'Talk', filter: 'discussion', description: 'One topic.' }] }, async () => { await fn.runRhythm(rhythm, org, [{ slot: { ritual_id: 'x', part: 'before' }, date: '2027-01-08' }]); });
  await take('brief', {}, async () => { await fn.brief({ ...rhythm, repeats: 'daily', starts_on: '2026-01-01' }, org, '2027-01-07T09:00', false); });
  await take('reminders', { items: [{ id: 'c', org_id: 'o', owner_id: 'u-ann', kind: 'commitment', title: 'Call', due_on: '2027-01-07', state: 'open', archived: false }] }, async () => { await fn.reminders(org, '2027-01-06T08:00', false); });
  await take('weigh in', { items: [item], iterations: [about] }, async () => (await fn.asyncMails(about, org, {})).mails);
  await take('all input is in', { items: [item], iterations: [about] }, async () => { await fn.aboutReady('it-1', 'deadline'); });
  await take('decided', { items: [item] }, () => fn.decidedMails(about, item, org, 'u-jon'));
  await take('digest', { notifications: [{ id: 'n', org_id: 'o', user_id: 'u-ann', actor_id: 'u-jon', record_kind: 'item', record_id: 'i', kind: 'comment', text: 'Hi' }] }, async () => { await fn.digest(org, '2027-01-06T08:00', false); });
  await take('comment notice', { record_comments: [{ id: 'cm', org_id: 'o', kind: 'item', record_id: 'i', user_id: 'u-jon', body: 'Hi' }] }, async () => { await fn.commentNotice('cm'); });
  await take('ideas invite', { behaviors: [{ id: 'b', org_id: 'o', title: 'Listen' }] }, async () => { await fn.ideasInvite('o', 'b', 'u-jon'); });
  await take('capture notice', { rhythm_people: [{ user_id: 'u-ann' }] }, async () => { await fn.captureNotice(rhythm); });
  return all;
}

test('meeting, session, and item emails, with a color and without', async () => {
  for (const accent of [BLUE, '#9C7A3C', null]) {
    for (const m of await portalMails(accent)) {
      filled(m.html, accent);
      // An outlined button takes the color as its border, with words that can be read.
      for (const [, s] of m.html.matchAll(/<a\b[^>]*style="([^"]*background:#fff[^"]*)"/g)) assert.ok(s.includes('color:#151A18') && s.includes(`border:1px solid ${buttonColors(accent).fill}`), s);
    }
  }
});

test('records emailed by hand, welcomes, invitations, notes, and billing', async () => {
  await load('share-story/index.ts');
  const share = mail.handler;
  for (const accent of [BLUE, SUN, null]) {
    world({ stories: [{ id: 's', org_id: 'o', body: 'Done.', author_name: 'Ann', created_at: '2027-01-02T12:00:00Z', organizations: { name: 'O', accent }, story_attachments: [] }] });
    await share(new Request('https://f.test/x', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify({ kind: 'story', id: 's', recipients: ['a@x.test'] }) }));
    filled(sent()[0].html, accent);
    filled(welcomeMail({ orgName: 'O', name: 'A', to: 'a@x.test', role: 'member', appUrl: 'https://app.test', accent }).html, accent);
    filled(renderConfirm(confirmMail('invite', { orgName: 'O' }), 'https://app.test/?verify=t', accent).html, accent);
    world();
    await send.sendNote('a@x.test', 'S', ['L'], { label: 'B', url: 'https://app.test' }, '', null, accent);
    filled(sent()[0].html, accent);
    world();
    const admin = { auth: { admin: { generateLink: async () => ({ data: { properties: { hashed_token: 'h' }, user: { id: 'u' } } }) } } };
    await send.sendPasswordLink(admin, { email: 'a@x.test', existing: true, subject: 'S', lines: ['L'], button: 'B', accent });
    filled(sent()[0].html, accent);
    world();
    await billing.sendBillingEmail(['a@x.test'], 'S', 'Body', { label: 'Pay', path: '?open=billing' }, { label: 'Receipt', url: 'https://app.test/r' }, true, accent);
    filled(sent()[0].html, accent, 2);
  }
});

test('the invitation keeps the same button color in dark mode', () => {
  for (const accent of [BLUE, SUN, null]) {
    const c = buttonColors(accent);
    const { html } = renderConfirm(confirmMail('invite', { orgName: 'O' }), 'https://app.test/?verify=t', accent);
    const edge = contrast(c.fill, '#1B222A') < 3 ? ';border:1px solid #B9C4CF!important' : '';
    assert.ok(html.includes(`.cm-btn{background:${c.fill}!important${edge}}.cm-btn a{color:${c.text}!important}`));
    assert.ok(html.includes(`bgcolor="${c.fill}"`));
  }
});

test('an invitation reads the color when it is sent, and a renewed link reads it again', async () => {
  let accent = BLUE;
  const d = {
    appUrl: 'https://app.test', sendConfirm: send.sendConfirm,
    admin: {
      rpc: async (name) => ({ data: name === 'link_renew' ? { state: 'renewed', kind: 'invite', email: 'a@x.test', token: 't2', details: { name: 'A' }, org_name: 'O' } : { token: 't' }, error: null }),
      from: db.from
    }
  };
  const tables = () => ({ organizations: [{ id: 'o', accent }], email_links: [{ email: 'a@x.test', kind: 'invite', org_id: 'o' }] });
  world(tables());
  await accounts.sendInvite(d, { email: 'a@x.test', userId: 'u', orgId: 'o', name: 'A', orgName: 'O', role: 'member' });
  filled(sent()[0].html, BLUE);
  accent = SUN;
  world(tables());
  await accounts.renewLink(d, 'old');
  filled(sent()[0].html, SUN);
  // No organization yet: a trial's confirmation and a free account are gold.
  world(tables());
  await accounts.sendLink(d, 'account', { email: 'a@x.test', details: { name: 'A' } });
  filled(sent()[0].html, null);
});

test('two organizations at once keep their own colors', async () => {
  const two = [['#1f3a93', 'one'], ['#7a1f3a', 'two']];
  world({ memberships: PEOPLE('one') });
  const both = await Promise.all(two.map(([accent]) => fn.decidedMails(about, item, { ...orgOf('one', accent), id: 'one' }, 'u-jon')));
  both.forEach((mails, i) => { assert.ok(mails.length); for (const m of mails) filled(m.html, two[i][0]); });
});

test('no old button fill is left in any email', () => {
  const files = ['_shared', ...readdirSync(root).filter((n) => n !== '_shared')].flatMap((dir) => readdirSync(root + dir).map((f) => `${dir}/${f}`));
  for (const f of files.filter((n) => /\.(ts|js)$/.test(n))) assert.doesNotMatch(readFileSync(root + f, 'utf8'), /background(-color)?:\s*#(3F5951|1F75AE|0B4F8A)|bgcolor="#(3F5951|1F75AE|0B4F8A)/i, f);
});

test('answers to a reply, and survey invitations', async () => {
  const inbound = await load('email-inbound/index.ts', ['replyMail', 'changeList', 'btn', 'small']);
  for (const accent of [BLUE, null]) {
    const org = { id: 'o', name: 'O', accent };
    const w = { kind: 'rhythm', rituals: [], date: '2027-01-08' };
    const list = inbound.changeList(org, w, [{ id: 'c', label: 'Done', open: 'https://app.test/?open=x' }], [], {});
    // Undo keeps its own color; the other takes the organization's.
    assert.match(list, /color:#8E3B2F;border:1px solid #8E3B2F/);
    assert.ok(list.includes(`color:#151A18;border:1px solid ${buttonColors(accent).fill}`));
    filled(inbound.replyMail({ org, to: 'a@x.test', replyTo: null, mail: {}, name: 'N', kicker: 'K', title: 'T', lines: list, after: inbound.btn(accent, 'Open it', 'https://app.test/x') }).html, accent);
  }
  await load('checks/index.ts');
  const checks = mail.handler;
  for (const [org_id, accent] of [['o', BLUE], [null, BLUE], ['o', null]]) {
    for (const kind of ['team', 'inspire']) {
      world({ check_surveys: [{ id: 's', code: 'ABC', owner_id: 'u-jon', kind, org_id, label: 'Team' }], organizations: [{ id: 'o', name: 'O', accent }] });
      rpcs.within_limit = () => true;
      const res = await checks(new Request('https://f.test/checks', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify({ action: 'invite', code: 'ABC', emails: ['a@x.test'] }) }));
      assert.equal(res.status, 200, await res.clone().text());
      filled(sent()[0].html, org_id ? accent : null);
    }
  }
});

test('two invitations sent at once each read their own organization’s color', async () => {
  const d = { appUrl: 'https://app.test', sendConfirm: send.sendConfirm, admin: { rpc: async () => ({ data: { token: 't' }, error: null }), from: db.from } };
  world({ organizations: [{ id: 'one', accent: '#1f3a93' }, { id: 'two', accent: '#7a1f3a' }] });
  await Promise.all(['one', 'two'].map((o) => accounts.sendInvite(d, { email: `${o}@x.test`, userId: o, orgId: o, name: 'A', orgName: o, role: 'member' })));
  assert.equal(sent().length, 2);
  for (const m of sent()) filled(m.html, m.to[0] === 'one@x.test' ? '#1f3a93' : '#7a1f3a');
});

test('the card’s top line and kicker start navy too', async () => {
  const { cardEmail } = await load('_shared/card.ts');
  for (const accent of [null, '', 'red', '"><b>', BLUE, '#9C7A3C']) {
    const html = cardEmail({ accent, orgName: 'O', kicker: 'K', title: 'T', inner: '' });
    assert.ok(html.includes(`border-top:4px solid ${colorOr(accent)}`), String(accent));
    assert.ok(html.includes(`color:${colorOr(accent)};margin:0 0 8px`), String(accent));
  }
  assert.ok(contrast('#0E3A52', '#1B222A') < 3, 'so the dark invitation gets its edge');
});
