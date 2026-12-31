// What an email holds: a plain text version of it, one whole HTML document, who
// is writing, and links to the portal only. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, sent, load, db } from './email-world.mjs';
import { htmlToText } from '../supabase/functions/_shared/html-text.js';
import { welcomeMail } from '../supabase/functions/_shared/welcome.js';
import { confirmMail, renderConfirm } from '../supabase/functions/_shared/confirm-mail.js';

const fn = await load('rhythm-emails/index.ts', ['asyncMails', 'recapMails', 'runRhythm', 'reminders', 'deliver']);
const { cardEmail } = await load('_shared/card.ts');
const send = await load('_shared/send.ts');
const accounts = await load('_shared/accounts.ts');

const NAME = 'O’Brien & <Sons>';
const PLAIN = "Robin O'Vale & Co <North>";

/** The rules every message keeps. */
function sound(m, { portal = 'https://app.test' } = {}) {
  assert.ok(m.html && m.text, 'html and text');
  assert.equal(m.html.match(/<html\b/g)?.length, 1);
  assert.match(m.html, /^<!doctype html>\s*<html lang="en">/);
  assert.match(m.html, /<meta charset="utf-8">/);
  assert.match(m.html, /<meta name="viewport"/);
  assert.match(m.html, /<title>[^<]+<\/title>/);
  assert.doesNotMatch(m.text, /^[ \t]/m, 'no leading spaces');
  assert.doesNotMatch(m.text, /\n{3,}/, 'no runs of blank lines');
  assert.doesNotMatch(m.text, /<\/?(p|div|a|br|li|ul|h1|html|head|style)\b/i);
  for (const [, url] of m.html.matchAll(/href="([^"]*)"/g)) assert.ok(url.startsWith(portal), `off the portal: ${url}`);
  for (const [url] of m.text.matchAll(/https?:\/\/\S+/g)) assert.ok(url.startsWith(portal), `off the portal: ${url}`);
  if (m.subject) assert.doesNotMatch(m.subject, /[\r\n]/);
}

test('plain text: one item a line, each button as label and address, typed breaks kept', () => {
  const text = htmlToText(`<html><head><title>No</title><style>p{}</style></head><body>
    <div>
        <p>Hello   there,</p>
        <ul>
          <li><p>One</p></li>
          <li>Two &amp; <b>three</b></li>
        </ul>
        <p><a style="x" href="https://app.test/a?b=1&amp;c=2">Open it</a></p>
        <p><a href="https://app.test/x">https://app.test/x</a></p>
        <p style="white-space:pre-wrap">first
second &lt;b&gt;</p>
    </div></body></html>`);
  assert.equal(text, 'Hello there,\n\n- One\n\n- Two & three\n\nOpen it: https://app.test/a?b=1&c=2\n\nhttps://app.test/x\n\nfirst\nsecond <b>'.replace('- One\n\n- ', '- One\n- '));
});

test('the card is one document, escapes names, and says who sent it', () => {
  const html = cardEmail({ orgName: NAME, kicker: 'K', title: NAME, inner: '<p>Hi</p>' });
  sound({ html, text: htmlToText(html) });
  assert.match(html, /<title>O’Brien &amp; &lt;Sons&gt;<\/title>/);
  assert.match(htmlToText(html), /Sent by Horizon Line Group for O’Brien & <Sons>\.$/);
});

const org = { id: 'org-1', name: PLAIN, digest_enabled: true, execute_enabled: true, rhythms_enabled: true };
const jon = { org_id: 'org-1', user_id: 'u-jon', display_name: 'Jon Smith', email: 'jon@x.test', inactive: false };
const ann = { org_id: 'org-1', user_id: 'u-ann', display_name: NAME, email: 'ann@x.test', inactive: false, reminders: true };
const rhythm = { id: 'r-1', org_id: 'org-1', name: 'Weekly\r\nBcc: x', audience: 'people' };
const run = { id: 'it-1', org_id: 'org-1', rhythm_id: 'r-1', recorded_by: 'u-jon', async_until: '2027-01-08T23:00:00Z', live_invites: ['u-ann'], status: 'open' };
const base = { organizations: [org], memberships: [jon, ann], rhythms: [rhythm], rhythm_people: [{ rhythm_id: 'r-1', user_id: 'u-ann' }] };

test('portal emails: text, one document, portal links, and one-line subjects', async () => {
  const review = { ...base, culture_reviews: [{ iteration_id: 'it-1' }] };
  const made = async (tables, make) => { world(tables); const mails = await make(); await fn.deliver(mails); return sent(); };
  const all = [
    ...await made(review, async () => (await fn.asyncMails(run, org, {})).mails),
    ...await made(review, async () => (await fn.asyncMails(run, org, { reminder: true })).mails),
    ...await made(base, async () => (await fn.asyncMails(run, org, {})).mails)
  ];
  world(base);
  world({ ...base, rituals: [{ id: 'x', name: 'Talk', title: 'Talk', filter: 'discussion', description: 'Bring one topic.' }] });
  await fn.runRhythm(rhythm, org, [{ slot: { ritual_id: 'x', part: 'before' }, date: '2027-01-08' }]);
  all.push(...sent());
  world({ ...base, items: [{ id: 'c', org_id: 'org-1', owner_id: 'u-ann', kind: 'commitment', title: NAME, due_on: '2027-01-07', state: 'open', archived: false }] });
  await fn.reminders(org, '2027-01-06T08:00', false);
  all.push(...sent());
  assert.ok(all.length >= 4);
  for (const m of all) {
    sound(m);
    assert.match(m.text, /Sent by Horizon Line Group for Robin O'Vale & Co <North>\./);
  }
});

test('the review email says what the portal is, and shows the plain link', async () => {
  world({ ...base, culture_reviews: [{ iteration_id: 'it-1' }] });
  const [m] = (await fn.asyncMails(run, org, {})).mails;
  assert.match(m.text, /opened a Culture review\. It closes [^\n]+\n\nThe Culture Portal is where Robin O'Vale & Co <North> keeps its values and behaviors, and practices them\./);
  assert.match(m.text, /Start the review: https:\/\/app\.test\/\?open=async%3Ait-1\n\nButton not working\? Copy this link into your browser:\nhttps:\/\/app\.test\/\?open=async%3Ait-1\n/);
});

test('the invitation names who added them when known, and a reply reaches them', () => {
  const inviter = { name: 'Robin\r\nVale', email: 'robin@x.test' };
  const named = renderConfirm(confirmMail('invite', { name: 'Sam', orgName: "O'Neil & Sons", role: 'member', inviter }), 'https://app.test/?verify=t');
  sound(named);
  assert.match(named.text, /\nRobin Vale added you to O'Neil & Sons on the Culture Portal as a member\.\n\nThe Culture Portal is where O'Neil & Sons keeps its values and behaviors, and practices them\./);
  assert.match(named.html, /O&#39;Neil &amp; Sons/);
  assert.equal(named.reply_to, 'robin@x.test');
  assert.equal(named.subject, 'You’re invited to the O\'Neil & Sons Culture Portal');
  assert.match(named.text, /Button|Confirm my email: https:\/\/app\.test\/\?verify=t/);
  const bare = renderConfirm(confirmMail('invite', { name: 'Sam', orgName: 'Maple Works' }), 'https://app.test/?verify=t');
  sound(bare);
  assert.match(bare.text, /Sam, you’ve been added to Maple Works on the Culture Portal as a member\./);
  assert.equal('reply_to' in bare, false);
  const odd = confirmMail('invite', { orgName: 'M', inviter: { name: 'R', email: 'a@x.test\r\nBcc: b@x.test' } });
  assert.equal(odd.replyTo, undefined);
});

test('the inviter goes with the link, so a new one still names them', async () => {
  const held = [];
  const d = {
    appUrl: 'https://app.test', sendConfirm: send.sendConfirm,
    admin: { rpc: async (name, args) => { held.push(args); return { data: { token: 't' }, error: null }; }, from: db.from }
  };
  world();
  const inviter = { name: 'Robin Vale', email: 'robin@x.test' };
  await accounts.sendInvite(d, { email: 'sam@x.test', userId: 'u', orgId: 'o', name: 'Sam', orgName: 'Maple Works', role: 'member', inviter });
  assert.deepEqual(held[0].p_details.inviter, inviter);
  assert.equal(sent()[0].reply_to, 'robin@x.test');
  sound(sent()[0]);
});

test('account notes are one document too, with a one-line subject', async () => {
  world();
  await send.sendNote('a@x.test', 'Join the M\r\nBcc: x Culture Portal', [`You’ve been invited to join ${NAME}.`], { label: 'See the invitation', url: 'https://app.test/?join=1' });
  sound(sent()[0]);
});

test('the welcome: text, escaped names, and “practiced”', () => {
  for (const password of [true, false]) {
    const m = welcomeMail({ orgName: PLAIN, name: '<b>Sam</b>\r\n', to: 'sam@x.test', role: 'member', appUrl: 'https://app.test', password });
    sound(m);
    assert.match(m.html, /&lt;b&gt;Sam&lt;\/b&gt;, welcome to the Robin O&#39;Vale &amp; Co &lt;North&gt;/);
    assert.match(m.text, /- Home: the purpose, the values, and the behavior being practiced this week\.\n- Name:/);
    assert.match(m.text, /Open the portal: https:\/\/app\.test/);
    assert.doesNotMatch(m.html, /practised/);
  }
});

test('a record emailed by hand has its text version', async () => {
  await load('share-story/index.ts');
  const { mail } = await import('./email-world.mjs');
  world({ stories: [{ id: 's', org_id: 'org-1', body: 'They did it.', author_name: PLAIN, created_at: '2027-01-02T12:00:00Z', behaviors: null, organizations: { name: 'A\r\nB' }, story_attachments: [] }] });
  const res = await mail.handler(new Request('https://f.test/share-story', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify({ kind: 'story', id: 's', recipients: ['ann@x.test'] }) }));
  assert.equal(res.status, 200, await res.clone().text());
  sound(sent()[0]);
  assert.match(sent()[0].text, /Open it in the portal: https:\/\/app\.test/);
});
