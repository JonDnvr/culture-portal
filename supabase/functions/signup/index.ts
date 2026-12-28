// supabase/functions/signup/index.ts
// The public entry points: a free account, standing up a new portal, and asking
// to join an existing one. All need the service role, so none can run in a
// browser, and all are deliberately narrow about what they will do. One account
// works in the portal and the surveys app, so someone signed in is recognized
// here and never asked for a second one.
//
//   supabase functions deploy signup --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { APP_URL, plain, sendConfirm, sendPasswordLink } from '../_shared/send.ts';
import { HAVE_ONE, linkInfo, openLink, renewLink, sendLink, startTrial, trialEndsOn, unconfirmedUser, type LinkDeps } from '../_shared/accounts.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } }
);

/** A little content so the first sign-in is not an empty screen. */
const EXAMPLE = {
  values: [
    { name: 'Challenge', description: 'Hold a high bar, and push each other to reach it.' },
    { name: 'Candor', description: 'Say the hard thing early, to the person who can act on it.' },
    { name: 'Care', description: 'Full attention, real regard, and a team that is good to be on.' }
  ],
  systems: ['Meetings', 'Onboarding', 'Recognition'],
  // Where each example behavior is built into a system, by behavior number.
  placements: [
    { number: 1, system: 'Meetings', owner: 'Whoever leads the meeting', cadence: 'Every meeting',
      artifact: 'Commitments read back at the open',
      template: 'Open every meeting by reading last week\'s commitments aloud: who, what and the date. Anyone whose date will move says so now.' },
    { number: 2, system: 'Onboarding', owner: 'Hiring manager', cadence: 'First week',
      artifact: 'A first-week check-in',
      template: 'On day five, ask the new person: what have you noticed that nobody has said out loud yet?' },
    { number: 3, system: 'Recognition', owner: 'Team lead', cadence: 'Weekly',
      artifact: 'One named credit in the weekly note',
      template: 'Name the person, what they did, and the difference it made. One line is enough.' }
  ],
  // A ritual of its own, applied to one behavior, alongside the weekly practice.
  ritual: {
    name: 'Friday wins round', cadence: 'Fridays, 10 minutes', owner: 'Team lead',
    description: 'Ten minutes at the end of the week to name who did good work, and what it made possible.',
    practice: [
      '1. Each person names one teammate and one thing they did this week.', '',
      '2. Say the effect: what it made easier, faster or better.', '',
      '3. The lead writes the names down for the weekly note.'
    ].join('\n'),
    behaviors: [3]
  },
  // A little history, recorded by the culture champion, so Practice, Recognize
  // and the home page show what a working portal looks like.
  activity: {
    runs: [
      { ritual: 'practice', behavior: 1, daysAgo: 2,
        notes: 'Example. Read the behavior aloud; two people named a date that had slipped and reset it on the spot.' },
      { ritual: 'example', behavior: 3, daysAgo: 3,
        notes: 'Example. Six wins named. The customer-support team came up twice.' },
      // Today, so "Practiced this week" on the home page is never empty.
      { system: 'Meetings', behavior: 1, daysAgo: 0,
        notes: 'Example. Commitments read back at the open; one date moved, and it was said before it passed.' }
    ],
    recognition: {
      behavior: 3, daysAgo: 4, recipient: 'A teammate', title: 'Named the people behind the launch',
      body: 'Example. At the all-hands, they listed by name the four people who made the launch happen, and what each one did. Two of them had never been mentioned in a meeting before.'
    },
    story: {
      behavior: 2, daysAgo: 6,
      body: 'Example. A project lead said in week two that the deadline was not going to hold. We moved scope instead of finding out in week eight.'
    }
  },
  // An award in the catalog, and one given to an example team, so the
  // Awards page shows what a crest looks like. The team has nobody on it.
  award: {
    team: 'Example team',
    type: {
      name: 'The Keystone Award', grantable_to: 'both',
      description: 'For carrying our values when it would have been easier not to.',
      values: ['Challenge', 'Care']
    },
    grant: {
      daysAgo: 5,
      citation: 'Example. Held every commitment through the move to the new system, and named each person who made it work.'
    }
  },
  behaviors: [
    {
      number: 1, title: 'Honor commitments', categories: ['Character', 'Change'],
      description: 'If you say you will do it, it gets done on the date you said. If the date moves, you say so before it passes.',
      quick_tip: 'Say the date out loud when you make the commitment.',
      coaching_tips: ['Ask for the date, not the intent.', 'Thank an early reset publicly.'],
      teaching_points: ['A commitment has three parts: what, who and when.', 'Resetting early is honoring it; going quiet is breaking it.'],
      questions: ['What commitment are you carrying that will slip?', 'Where do dates get assumed instead of stated?'],
      failure_state: 'The date passes and nobody mentions it.',
      hard_rule: 'Any date that will be missed is reset before it passes, in writing.',
      values: ['Challenge']
    },
    {
      number: 2, title: 'Say the hard thing early', categories: ['Character', 'Change'],
      description: 'Raise the problem while it is small, to the person who can do something about it.',
      quick_tip: 'If you are rehearsing it in the car, send the message today.',
      coaching_tips: ['Thank the person before you respond to the content.', 'Ask directly: what are you not telling me?'],
      teaching_points: ['Problems raised early are cheap.', 'Silence is a decision, and usually the expensive one.'],
      questions: ['What are you sitting on right now?', 'What would make it safer to speak up here?'],
      failure_state: 'It comes out in a resignation, or in a meeting where it is too late.',
      hard_rule: 'Anything raised in good faith is heard without consequence.',
      values: ['Candor', 'Challenge']
    },
    {
      number: 3, title: 'Credit people out loud', categories: ['Connection'],
      description: 'Say specifically who did the work, in front of others, close to when it happened.',
      quick_tip: 'Name the person, the behavior and the effect.',
      coaching_tips: ['Open meetings with a credit rather than closing with one.', 'Make sure credit reaches the roles nobody sees.'],
      teaching_points: ['Recognition is information about what matters here.', 'People repeat what gets named.'],
      questions: ['Whose work went unnamed this month?', 'Which roles here get thanked least?'],
      failure_state: 'Good work disappears and the person who did it hears nothing.',
      hard_rule: 'Every weekly meeting names at least one person and what they did.',
      values: ['Care']
    }
  ],
  practiceRitual: {
    applies_to_all: true,
    name: 'Behavior of the week practice',
    cadence: 'Every Mtg , 3 minutes',
    owner: 'Whoever is leading the meeting',
    description: "The short session that puts the week's behavior in front of the team. It applies to every meeting for the week that has > 3 people.",
    practice: [
      '1. Read the behavior out loud.', '',
      "2. Ask the week's discussion question to a particular person.", '',
      '3. Say why it is on the list and the difference it makes.', '',
      '4. Who saw someone do this well?', '',
      '5. Someone names a place they will practice it this week.'
    ].join('\n')
  }
};

async function sendWelcome(orgName: string, to: string, name: string, role: string) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return;
  const appUrl = Deno.env.get('PUBLIC_APP_URL') ?? '';
  const body = `
<div style="font-family:Georgia,serif;max-width:600px;line-height:1.55;color:#151A18">
  <h2 style="font-size:21px">${name}, welcome to the ${orgName} culture portal.</h2>
  <p>You have been added as a ${role}.</p>
  <p style="font-family:Arial,sans-serif;font-size:13px;color:#3E4A46">
    <strong>Signing in</strong><br>
    Email: ${to}<br>
    ${appUrl ? `<a href="${appUrl}" style="display:inline-block;margin:8px 0;font-size:14px;color:#fff;background:#3F5951;padding:10px 18px;border-radius:4px;text-decoration:none">Open the portal</a><br>` : ''}
  </p>
  <p><strong>What you will find</strong></p>
  <ul style="font-size:15px;color:#3E4A46">
    <li><strong>Home</strong>: the purpose, the values, and the behavior being practised this week.</li>
    <li><strong>Name</strong>: every behavior, with coaching tips, teaching points and discussion questions.</li>
    <li><strong>Practice</strong>: the weekly practice session, the rituals and the systems that carry them.</li>
    <li><strong>Recognize</strong>: recognize someone by name, and add stories of the behaviors happening.</li>
  </ul>
  <p style="font-size:15px;color:#3E4A46">
    When you sign in you will be asked to rate a couple of behaviors. It takes about thirty
    seconds, and it is how the team sees where the culture is strong and where it is thin.
  </p>
  <p style="font-family:Arial,sans-serif;font-size:12px;color:#5F6C67">— ${orgName}</p>
</div>`;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('STORY_FROM_EMAIL') ?? 'culture@example.com',
      to: [to],
      subject: `Welcome to the ${orgName} culture portal`,
      html: body
    })
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const body = await req.json();
    const { action } = body;
    // Signed in already? Then the account is theirs, whatever the form says.
    const { data: { user: caller } } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')).catch(() => ({ data: { user: null } }));
    const lookup = async (e: string) => ((await admin.rpc('account_by_email', { p_email: e })).data ?? [])[0] ?? null;
    const inOrg = async (id: string) => !!(await admin.from('memberships').select('org_id').eq('user_id', id).maybeSingle()).data;
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    const within = async (e: string) => (await admin.rpc('within_limit', { p_key: `link:${e}`, p_max: 5, p_window: '1 hour' })).data === true
      && (await admin.rpc('within_limit', { p_key: `linkip:${ip}`, p_max: 30, p_window: '1 hour' })).data === true;

    /* ------------------------------------------------- a free account */
    // Making an account for an email that has one says so, so they can sign in there and then. That tells a caller which
    // emails have accounts, so the per-email and per-address limits below come first. "Forgot password" (reset) and the
    // portal answer the same either way.
    if (action === 'create-account') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const name = plain(body.name, 80);
      if (!isEmail(email)) return json({ error: 'That email address does not look right' }, 400);
      if (!(await within(email))) return json({ error: 'Too many tries. Wait an hour, then ask again.' }, 429);
      const next = body.next === 'portal' ? 'portal' as const : 'checks' as const;
      const check = ['culture', 'inspire', 'maturity'].includes(body.check) ? String(body.check) : 'team';
      const has = await lookup(email);
      // How many times an hour anyone at all is told an email has an account. It holds whatever address the caller claims
      // to come from. Once it is used up, new and existing emails are answered alike and nothing is kept for either.
      let quiet = false;
      if (next !== 'portal' && body.reset !== true) {
        const limit = { p_key: 'exists', p_max: 60, p_window: '1 hour' };
        quiet = (await admin.rpc('limit_reached', limit)).data !== false;
        if (!quiet && has?.confirmed) {
          if ((await admin.rpc('within_limit', limit)).data === true) return json({ exists: true });
          quiet = true;
        }
      }
      let id: string | null = null;
      let mail: { sent: boolean };
      if (has?.confirmed) {
        // Not a confirmation: an ordinary password link, with Supabase's short expiry.
        ({ mail } = await sendPasswordLink(admin, { email, existing: true, next, check, subject: 'You already have an account', button: 'Choose a new password',
          lines: ['Someone, probably you, asked for a Horizon Line Group account with this email. You already have one, and it works for both the surveys and the Culture Portal.', 'Sign in with your password as usual, or choose a new one here.'] }));
      } else {
        id = has?.id ?? await unconfirmedUser({ admin }, email, name);
        mail = await sendLink({ admin, appUrl: APP_URL, sendConfirm }, 'account', { email, userId: id, details: { name, next, check } });
      }
      if (!mail.sent) return json({ error: 'We could not send the email. Try again in a few minutes.' }, 502);
      // A result taken before the account existed waits there for whoever proves the email is theirs.
      const a = body.answers;
      const kind = ['culture', 'inspire', 'maturity'].includes(body.kind) ? String(body.kind) : 'team';
      if (!quiet && id && !has?.confirmed && Array.isArray(a) && a.length === { team: 24, culture: 24, inspire: 18, maturity: 10 }[kind] && a.every((v: unknown) => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 5)) {
        // deno-lint-ignore no-explicit-any
        const mix = (Array.isArray(body.mix) ? body.mix : []).slice(0, 18).filter((m: any) => Number.isInteger(m?.i) && m.i >= 0 && m.i < 18).map((m: any) => ({ i: m.i, note: String(m.note ?? '').slice(0, 500) }));
        await admin.from('check_results').delete().eq('user_id', id).eq('kind', kind);
        await admin.from('check_results').insert({ user_id: id, kind, answers: a, comment: String(body.comment ?? '').slice(0, 500), mix });
      }
      return json(quiet ? { ok: true, quiet: true } : { ok: true });
    }

    /* ---------------------------------------------- a brand new portal */
    // Signed in, the account is already theirs and the portal opens at once. Otherwise nothing is created until the
    // emailed link is used (accounts.ts).
    const openPortal = async ({ orgName, subtitle, championName, email, password, source, account }: { orgName: string; subtitle?: string; championName: string; email: string; password?: string; source?: unknown; account?: NonNullable<typeof caller> }) => {
      // R4: every new portal starts a 30-day trial of the unlimited plan, with
      // no card and no plan to pick. Its prices come from the platform defaults.
      const plan = 'unlimited';
      const cycle = null;
      const trialEnds = trialEndsOn(Date.now());   // the portal opens now, so the 30 days start now
      const { data: platform } = await admin.from('platform_settings').select('rates').eq('id', 1).maybeSingle();
      const r = platform?.rates;

      const { data: org, error: orgErr } = await admin.from('organizations').insert({
        slug: `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`,
        name: orgName.trim(),
        subtitle: subtitle?.trim() ?? null,
        initials: orgName.trim().slice(0, 2).toUpperCase(),
        mission: 'Write the shared purpose with your team. This line is an example until you change it.',
        vision: 'Write the vision with your team. This line is an example until you change it.',
        creed: 'We name the behavior, practice it weekly, and build it into how we already run.',
        plan, billing_cycle: cycle, trial_ends_at: trialEnds, trial_used: true,
        ...(r ? {
          rate_small_monthly: r.small.monthly, rate_small_yearly: r.small.yearly,
          rate_unlimited_monthly: r.unlimited.monthly, rate_unlimited_yearly: r.unlimited.yearly
        } : {}),
        has_example_content: true, weekly_set_at: new Date().toISOString()
      }).select().single();
      if (orgErr) return { error: orgErr.message as string };

      // A new account here has used the link we emailed, or came through one, so the address is confirmed.
      const { data: created, error: userErr } = account ? { data: { user: account }, error: null } : await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { display_name: championName.trim() }
      });
      if (userErr) {
        await admin.from('organizations').delete().eq('id', org.id);
        return { error: userErr.message as string };
      }

      const { error: memErr } = await admin.from('memberships').insert({
        org_id: org.id, user_id: created.user.id, role: 'champion',
        display_name: championName.trim(), email
      });
      if (memErr) {
        await admin.from('organizations').delete().eq('id', org.id);
        if (!account) await admin.auth.admin.deleteUser(created.user.id);
        return { error: memErr.message as string };
      }
      await admin.from('access_requests').update({ status: 'cancelled' }).eq('user_id', created.user.id).eq('status', 'pending');

      // Example content, all flagged so the app can mark and later clear it.
      const { data: values } = await admin.from('values_').insert(
        EXAMPLE.values.map((v, i) => ({ org_id: org.id, ...v, position: i, is_example: true }))
      ).select();
      const { data: systems } = await admin.from('system_categories').insert(
        EXAMPLE.systems.map((name, i) => ({ org_id: org.id, name, position: i, is_example: true }))
      ).select();
      const { data: practice } = await admin.from('rituals')
        .insert({ org_id: org.id, ...EXAMPLE.practiceRitual }).select().single();
      const { behaviors: ritualFor, ...ritualFields } = EXAMPLE.ritual;
      const { data: ritual } = await admin.from('rituals')
        .insert({ org_id: org.id, ...ritualFields, is_example: true }).select().single();

      const valueId = Object.fromEntries((values ?? []).map((v) => [v.name, v.id]));
      const systemId = Object.fromEntries((systems ?? []).map((s) => [s.name, s.id]));
      const behaviorId: Record<number, string> = {};
      for (const b of EXAMPLE.behaviors) {
        const { values: names, categories: cs, ...rest } = b;
        const { data: row } = await admin.from('behaviors')
          .insert({ org_id: org.id, ...rest, is_example: true }).select().single();
        if (row) {
          behaviorId[b.number] = row.id;
          // R7: the 6Cs live on behaviors.
          await admin.from('behavior_categories').insert(cs.map((category) => ({ behavior_id: row.id, category })));
          await admin.from('behavior_values').insert(
            names.map((n) => ({ behavior_id: row.id, value_id: valueId[n] })).filter((x) => x.value_id)
          );
          if (b.number === 1) {
            await admin.from('organizations').update({ weekly_behavior_id: row.id }).eq('id', org.id);
          }
        }
      }

      // R9: the six seeded systems and their rituals, built on the practice ritual.
      await admin.rpc('seed_r9_systems', { o: org.id });

      // Systems and the example ritual, applied to the example behaviors.
      await admin.from('placements').insert(EXAMPLE.placements
        .filter((p) => behaviorId[p.number] && systemId[p.system])
        .map((p) => ({
          org_id: org.id, behavior_id: behaviorId[p.number], system_category_id: systemId[p.system],
          owner: p.owner, cadence: p.cadence, artifact: p.artifact, template: p.template
        })));
      if (ritual) {
        await admin.from('behavior_rituals').insert(ritualFor
          .filter((n) => behaviorId[n]).map((n) => ({ behavior_id: behaviorId[n], ritual_id: ritual.id })));
      }

      // A little history in the champion's name. Everything is marked as an
      // example, so "Clear example content" takes it away with the rest.
      const champ = { id: created.user.id, name: championName.trim() };
      const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
      const { runs, recognition, story } = EXAMPLE.activity;
      await admin.from('iterations').insert(runs
        .filter((x) => behaviorId[x.behavior])
        .map((x) => ({
          org_id: org.id,
          ritual_id: x.ritual === 'practice' ? practice?.id ?? null : x.ritual === 'example' ? ritual?.id ?? null : null,
          system_category_id: x.system ? systemId[x.system] ?? null : null,
          behavior_ids: [behaviorId[x.behavior]],
          recorded_by: champ.id, recorded_by_name: champ.name,
          held_at: daysAgo(x.daysAgo), created_at: daysAgo(x.daysAgo),
          notes: x.notes, is_example: true
        }))
        .filter((x) => x.ritual_id || x.system_category_id));
      if (behaviorId[recognition.behavior]) {
        await admin.from('recognitions').insert({
          org_id: org.id, behavior_id: behaviorId[recognition.behavior],
          author_id: champ.id, author_name: champ.name,
          recipient: recognition.recipient, recipient_user_id: null, title: recognition.title,
          body: recognition.body, created_at: daysAgo(recognition.daysAgo), is_example: true
        });
      }
      if (behaviorId[story.behavior]) {
        await admin.from('stories').insert({
          org_id: org.id, behavior_id: behaviorId[story.behavior],
          author_id: champ.id, author_name: champ.name,
          body: story.body, created_at: daysAgo(story.daysAgo), is_example: true
        });
      }

      const { award } = EXAMPLE;
      const { data: team } = await admin.from('teams')
        .insert({ org_id: org.id, name: award.team, is_example: true }).select().single();
      const { values: awardValues, ...typeFields } = award.type;
      const { data: awardType } = await admin.from('award_types')
        .insert({ org_id: org.id, ...typeFields, is_example: true }).select().single();
      if (awardType) {
        await admin.from('award_type_values').insert(awardValues
          .filter((n) => valueId[n]).map((n) => ({ award_type_id: awardType.id, value_id: valueId[n] })));
      }
      if (team && awardType) {
        await admin.from('award_grants').insert({
          org_id: org.id, award_type_id: awardType.id, team_id: team.id, recipient_name: team.name,
          granted_by: champ.id, granted_by_name: champ.name, citation: award.grant.citation,
          granted_at: daysAgo(award.grant.daysAgo), is_example: true
        });
      }

      // Which campaign brought this trial. A failure here never holds up the new portal.
      await admin.rpc('campaign_trial', { p_source: source ?? {} });

      await sendWelcome(org.name, email, championName.trim(), 'culture champion');
      {
        await admin.from('billing_events').insert({
          org_id: org.id, kind: 'trial-started',
          detail: { plan, cycle, until: trialEnds, by: championName.trim() }
        });
      }

      return { org };
    };

    const links: LinkDeps = {
      admin, appUrl: APP_URL, ip, sendConfirm, open: openPortal,
      // The button on an emailed link is proof of the address, so the session begins as one from a link: imported
      // website results and the opt-in both look for that. Its own client, so the service client stays itself.
      signIn: async (email) => {
        const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
        const one = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
        return (await one.auth.verifyOtp({ token_hash: data?.properties?.hashed_token ?? '', type: 'email' })).data?.session ?? null;
      }
    };
    const out = (r: { status: number; body: unknown }) => json(r.body, r.status);
    if (action === 'link-info') return out(await linkInfo(links, String(body.token ?? '')));
    if (action === 'link-open') return out(await openLink(links, String(body.token ?? ''), String(body.password ?? '')));
    if (action === 'link-renew') return out(await renewLink(links, String(body.token ?? '')));

    if (action === 'create-portal') {
      const orgName = String(body.orgName ?? '').trim(), championName = String(body.championName ?? '').trim(), subtitle = String(body.subtitle ?? '').trim();
      const email = caller ? caller.email!.toLowerCase() : String(body.championEmail ?? '').trim().toLowerCase();
      if (!orgName) return json({ error: 'Name the organization' }, 400);
      if (!championName) return json({ error: 'Give the culture champion a name' }, 400);
      if (!isEmail(email)) return json({ error: 'That email address does not look right' }, 400);
      if (!caller) return out(await startTrial(links, { email, orgName, subtitle, championName, source: body.source, invite: body.invite, choice: body.choice }));
      if (await inOrg(caller.id)) return json({ error: 'You already belong to an organization. You can be in one at a time.' }, 400);
      const made = await openPortal({ orgName, subtitle, championName, email, source: body.source, account: caller });
      return made.error ? json({ error: made.error }, 400) : json({ org: made.org, session: null });
    }

    /* ------------------------------------------- asking to join one */
    if (action === 'request-access') {
      const { orgName, note } = body;
      const clean = caller ? caller.email!.toLowerCase() : String(body.email ?? '').trim().toLowerCase();
      const name = plain(body.name, 80) || (caller ? String((await admin.rpc('account_name', { p_user: caller.id })).data ?? '') : '');
      if (!name) return json({ error: 'Give your name' }, 400);
      if (!isEmail(clean)) return json({ error: 'That email address does not look right' }, 400);
      if (!(await within(clean))) return json({ error: 'Too many tries. Wait an hour, then ask again.' }, 429);

      const { data: org } = await admin.from('organizations')
        .select('id, name').ilike('name', String(orgName ?? '').trim()).maybeSingle();
      if (!org) return json({ error: 'We could not find that organization. Check the name with your culture champion.' }, 404);

      let userId = caller?.id ?? null;
      if (caller) {
        if (await inOrg(caller.id)) return json({ error: 'You already belong to an organization. You can be in one at a time.' }, 400);
      } else {
        const has = await lookup(clean);
        if (has?.confirmed) return json({ error: HAVE_ONE }, 400);
        // An account with no password yet: the email proves the address and lets them choose one.
        userId = has?.id ?? await unconfirmedUser({ admin }, clean, name);
      }

      const { data: waiting } = await admin.from('access_requests')
        .select('id, org_id, user_id').eq('email', clean).eq('status', 'pending').limit(1).maybeSingle();
      if (waiting) {
        // They may be asking again because the link never came.
        if (!caller) await sendLink({ admin, appUrl: APP_URL, sendConfirm }, 'join', { email: clean, userId: waiting.user_id, orgId: waiting.org_id, details: { name, orgName: waiting.org_id === org.id ? org.name : (await admin.from('organizations').select('name').eq('id', waiting.org_id).maybeSingle()).data?.name, next: 'portal' } });
        return json({ error: 'You already have a request waiting.' }, 400);
      }

      const { error } = await admin.from('access_requests').insert({
        org_id: org.id, name, email: clean, user_id: userId, note: String(note ?? '').trim().slice(0, 500) || null, status: 'pending'
      });
      if (error) return json({ error: error.message }, 400);
      if (!caller) {
        const mail = await sendLink({ admin, appUrl: APP_URL, sendConfirm }, 'join', { email: clean, userId, orgId: org.id, details: { name, orgName: org.name, next: 'portal' } });
        if (!mail.sent) {
          await admin.from('access_requests').delete().eq('user_id', userId).eq('org_id', org.id).eq('status', 'pending');
          return json({ error: 'We could not send the email. Try again in a few minutes.' }, 502);
        }
      }

      return json({ org: org.name });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});
