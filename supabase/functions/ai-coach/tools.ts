// supabase/functions/ai-coach/tools.ts
// What Miles can propose. A tool call never writes anything: it is checked,
// resolved to real records, and returned as a card. The person presses Save,
// and the change is made as them, under the same rules as any edit.

// deno-lint-ignore-file no-explicit-any
import { clock } from '../_shared/rhythm.js';
import { measureNumber, measureWeek, quarterName } from '../_shared/measureEntry.js';

const SIX_CS = ['Character', 'Connection', 'Cheer', 'Craft', 'Change', 'Cause'];
const BEHAVIOR_FIELDS = ['title', 'description', 'hard_rule', 'failure_state', 'quick_tip'];
const RITUAL_FIELDS = ['name', 'cadence', 'owner', 'description', 'practice'];
const FIELD_NAMES: Record<string, string> = {
  title: 'title', description: 'description', hard_rule: 'rule', failure_state: 'failure state', quick_tip: 'tip',
  name: 'name', cadence: 'cadence', owner: 'owner', practice: 'practice'
};
const KINDS = ['goal', 'rock', 'issue', 'commitment', 'decision'];
const STATES: Record<string, string[]> = {
  goal: ['open', 'done', 'dropped'], rock: ['open', 'done', 'dropped'], issue: ['open', 'working', 'solved', 'dropped'],
  commitment: ['open', 'done', 'cancelled'], decision: ['open', 'dropped']
};

const STRATEGY_TOOLS = [
  {
    name: 'propose_new_theme',
    description: 'Propose a new theme: an org-wide destination about three years out. Leaders, champions and admins confirm it.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        title: { type: 'string' },
        success_outcome: { type: 'string', description: 'What is true in three years when this goes well.' },
        description: { type: 'string', description: 'What it covers.' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE; leave out for the person asking.' }
      },
      required: ['title']
    }
  },
  {
    name: 'propose_new_initiative',
    description: 'Propose a new one-year initiative under a theme. Leaders, champions and admins confirm it.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        theme_ref: { type: 'string', description: 'The REF in [[t:REF]].' },
        title: { type: 'string' },
        done_means: { type: 'string', description: 'What is true at year end when this is done.' },
        year: { type: 'integer' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE; leave out for the person asking.' }
      },
      required: ['theme_ref', 'title']
    }
  },
  {
    name: 'propose_new_measure',
    description: 'Propose a new measure: a number tracked weekly until archived, under a theme. Leaders, champions and admins confirm it. It can carry bands (threshold, target, stretch) for the current quarter, year or 3-year version, saved with it.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        name: { type: 'string' },
        theme_ref: { type: 'string', description: 'The REF in [[t:REF]].' },
        unit: { type: 'string', description: '%, $M, people, days ...' },
        direction: { type: 'string', enum: ['up', 'down'], description: 'up when higher is better.' },
        note: { type: 'string', description: 'How it is counted.' },
        rollup: { type: 'string', enum: ['sum', 'avg', 'last'], description: 'Sum type: sum for counts and flows, avg for rates and scores, last for levels and balances.' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE; leave out for the person asking.' },
        bands: {
          type: 'array', description: 'Optional bands to set with it, one per horizon.',
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              horizon: { type: 'string', enum: ['quarter', 'year', 'three_year'] },
              threshold: { type: 'number' }, target: { type: 'number' }, stretch: { type: 'number' }
            },
            required: ['horizon']
          }
        }
      },
      required: ['name']
    }
  },
  {
    name: 'propose_measure_bands',
    description: "Propose bands (threshold, target, stretch) for an existing measure in one horizon: the current quarter, year or 3-year version, or the one planned ahead. Leaders, champions and admins confirm it. Leave out a band to keep its current value.",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        measure_ref: { type: 'string', description: 'The REF in [[m:REF]].' },
        horizon: { type: 'string', enum: ['quarter', 'year', 'three_year'] },
        which: { type: 'string', enum: ['current', 'ahead'], description: 'current by default; ahead for the version planned next.' },
        threshold: { type: 'number' }, target: { type: 'number' }, stretch: { type: 'number' }
      },
      required: ['measure_ref', 'horizon']
    }
  },
  {
    name: 'propose_measure_value',
    description: "Propose one measure's weekly number, as a card the person confirms. Use it when they state a measure's number (\"sales calls were 32\"). One call per measure and week. Only the measure's owner, or a leader, champion or admin, can enter it. Pass the number as they wrote it; never work one out, round it or guess it. A number read from a document or transcript goes on a card too, never anywhere else. If two measures could be the one they mean, ask which before calling. This never changes a period's final value (only Revise close does).",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        measure_ref: { type: 'string', description: 'The REF in [[m:REF]], or the measure name exactly as listed.' },
        value: { type: 'string', description: 'The number as the person wrote it, for example "32", "1,200", "$12k" or "4.5%". Nothing else in it.' },
        week: { type: 'string', description: 'YYYY-MM-DD, any day of the week meant. Leave out for this week.' }
      },
      required: ['measure_ref', 'value']
    }
  },
  {
    name: 'propose_new_behavior',
    description: "Propose a new behavior in the org's own words. Champions and admins confirm it. Interview first when building from scratch.",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        title: { type: 'string' },
        description: { type: 'string', description: 'One sentence.' },
        hard_rule: { type: 'string', description: 'What you always do.' },
        failure_state: { type: 'string', description: 'What failure looks like.' },
        quick_tip: { type: 'string', description: 'One thing to try this week.' },
        coaching_tips: { type: 'array', items: { type: 'string' }, description: 'For whoever coaches it, one idea each. Only when asked for or agreed.' },
        teaching_points: { type: 'array', items: { type: 'string' }, description: 'What to teach about it, one idea each. Only when asked for or agreed.' },
        questions: { type: 'array', items: { type: 'string' }, description: 'Questions to discuss it with. Only when asked for or agreed.' },
        value_names: { type: 'array', items: { type: 'string' }, description: 'Names of existing values it serves.' },
        categories: { type: 'array', items: { type: 'string', enum: SIX_CS }, description: 'Which of the 6Cs it belongs to, when the person named one or agreed.' }
      },
      required: ['title', 'description']
    }
  }
];

export const TOOLS = [
  {
    name: 'propose_behavior_edit',
    description: 'Propose new wording for one part of one behavior. Use when a champion or admin asks to change a behavior, or agrees to a change you suggested. Shown as a card they confirm; nothing changes until they press Save. Copy the full new text, not just the changed words.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        behavior_number: { type: 'integer', description: 'The number in [[b:N]].' },
        field: { type: 'string', enum: BEHAVIOR_FIELDS, description: 'hard_rule is the behavior\'s rule.' },
        new_text: { type: 'string', description: 'The complete new text for that field.' },
        reason: { type: 'string', description: 'One short sentence on why.' }
      },
      required: ['behavior_number', 'field', 'new_text', 'reason']
    }
  },
  {
    name: 'propose_ritual_edit',
    description: 'Propose new wording for one part of one ritual or system. Champions and admins confirm it.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        ritual_ref: { type: 'string', description: 'The REF in [[r:REF]].' },
        field: { type: 'string', enum: RITUAL_FIELDS },
        new_text: { type: 'string' },
        reason: { type: 'string' }
      },
      required: ['ritual_ref', 'field', 'new_text', 'reason']
    }
  },
  {
    name: 'propose_change',
    description: 'Draft a proposal to change a behavior, ritual or system, from a concern the person raises. Anyone can use it; it is saved as their own proposal, which a champion or admin decides on. Not for a champion or admin asking to change the wording directly (propose_behavior_edit, propose_ritual_edit). Ask at most one question before drafting.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        about: { type: 'string', enum: ['behavior', 'ritual', 'system'] },
        behavior_number: { type: 'integer', description: 'For a behavior: the number in [[b:N]].' },
        ritual_ref: { type: 'string', description: 'For a ritual: the REF in [[r:REF]].' },
        system_name: { type: 'string', description: 'For a system: its name, as in SYSTEMS.' },
        title: { type: 'string', description: 'The change in a few words.' },
        wording: { type: 'string', description: 'What they propose, complete and short, in their voice. For a behavior, its new description.' },
        reason: { type: 'string', description: 'One short sentence on why.' },
        none_covers: { type: 'boolean', description: 'True once you have seen the open proposals on it and none covers this.' },
        covered_by: { type: 'string', description: 'The id of an open proposal that already covers it, when the person agrees to add their view there.' },
        comment: { type: 'string', description: 'With covered_by: their view, in their words.' }
      },
      required: ['about']
    }
  },
  {
    name: 'propose_item_update',
    description: 'Propose a change to one existing item (goal, rock, issue, commitment or decision): its state, due date, owner, title, the code for this week (rocks: G on schedule, Y at risk, R blocked, C complete, D dropped) or theme. Use when the person clearly says what to change on an item they own, created, or administer.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        item_ref: { type: 'string', description: 'The REF in [[i:REF]].' },
        state: { type: 'string', enum: ['open', 'working', 'done', 'cancelled', 'dropped', 'solved'], description: 'working: action items and issues being worked on.' },
        due_on: { type: 'string', description: 'YYYY-MM-DD' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE.' },
        title: { type: 'string' },
        week_code: { type: 'string', enum: ['G', 'Y', 'R', 'C', 'D'], description: "A rock's code for THIS WEEK, the week shown as THIS WEEK in the status detail (it is saved to that week, not to an earlier one): G on schedule, Y at risk, R blocked, C complete, D dropped. To carry a rock's latest code into this week, propose that same code here." },
        theme_ref: { type: 'string', description: 'The REF in [[t:REF]].' }
      },
      required: ['item_ref']
    }
  },
  {
    name: 'propose_new_item',
    description: 'Propose creating one new item. Anyone can create commitments, issues, rocks and decisions; only leaders, champions and admins create goals. Ask for anything essential that is missing (a commitment needs a date) before proposing.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: KINDS },
        title: { type: 'string' },
        due_on: { type: 'string', description: 'YYYY-MM-DD. Required for a commitment.' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE; leave out for the person asking.' },
        theme_ref: { type: 'string' },
        initiative_ref: { type: 'string' },
        parent_ref: { type: 'string', description: 'An item this serves: a rock, issue or decision for a commitment; a rock an issue is tied to.' },
        measure_ref: { type: 'string', description: 'For an issue or commitment tied to a measure: the measure name exactly as listed.' },
        issue_type: { type: 'string', enum: ['blocker', 'idea', 'insight'] },
        priority: { type: 'string', enum: ['H', 'M', 'L'], description: 'For an issue: high, medium or low.' },
        done_means: { type: 'string', description: 'For a rock: one measurable sentence.' },
        details: { type: 'string' },
        value_names: { type: 'array', items: { type: 'string' }, description: 'For a decision: the existing values that guided it, when the person says so.' },
        visibility: { type: 'string', enum: ['person', 'team', 'org'], description: 'org (everyone in the org) by default; narrower only when asked.' }
      },
      required: ['kind', 'title']
    }
  },
  ...STRATEGY_TOOLS,
  {
    name: 'propose_comment',
    description: "Propose the person's comment (or answer) in the open async session on screen: Decide Async, a request for input, or any async run. The card holds their whole comment for that ritual and replaces what they had; they confirm it with Save, and Undo puts back what was there.",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        text: { type: 'string', description: 'Their whole comment, in their voice, first person. Plain text; new lines allowed.' },
        ritual_ref: { type: 'string', description: 'The REF in [[r:REF]]; leave out for the ritual on screen.' }
      },
      required: ['text']
    }
  },
  {
    name: 'propose_ritual_minutes',
    description: "Propose new minutes for one ritual on a system's session agenda, from how its runs went. Leaders, champions and admins confirm it.",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        ritual_ref: { type: 'string', description: 'The REF in [[r:REF]].' },
        minutes: { type: 'integer', minimum: 0, maximum: 600 },
        system_name: { type: 'string', description: 'Only this system, exactly as in SYSTEMS; leave out for every system it is in.' },
        reason: { type: 'string', description: 'The evidence, in one sentence.' }
      },
      required: ['ritual_ref', 'minutes', 'reason']
    }
  },
  {
    name: 'propose_agenda_order',
    description: "Propose a new order for a system's session rituals. Leaders, champions and admins confirm it.",
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        system_name: { type: 'string', description: 'Exactly as in SYSTEMS.' },
        order: { type: 'array', items: { type: 'string' }, description: 'Ritual REFs in the new order; any left out keep their order after these.' },
        reason: { type: 'string' }
      },
      required: ['system_name', 'order', 'reason']
    }
  },
  {
    name: 'propose_new_rhythm',
    description: 'Propose a new rhythm: a system run on a schedule for some people or a team. One sentence like "Ops, every Tuesday 9:00-10:25 from Dec 15, the agenda goes out Monday morning" is enough: the name defaults to the team and system ("Ops Leadership Team Session"). Ask for the day, time and who only when they are not clear.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        name: { type: 'string' },
        system_name: { type: 'string', description: 'Exactly as in SYSTEMS.' },
        repeats: { type: 'string', enum: ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly', 'none'] },
        weekday: { type: 'string', enum: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], description: 'For weekly and every 2 weeks.' },
        starts_on: { type: 'string', description: 'YYYY-MM-DD, the first session.' },
        starts_at: { type: 'string', description: 'HH:MM, 24-hour, Mountain time.' },
        ends_at: { type: 'string', description: 'HH:MM, 24-hour.' },
        team_name: { type: 'string', description: 'For a team: exactly as in TEAMS. Leave out to list people.' },
        people_names: { type: 'array', items: { type: 'string' }, description: 'Exactly as in PEOPLE; the person asking is added.' },
        before_days: { type: 'integer', description: 'Whole days before the session its Before rituals (the agenda) go out: "Monday morning" for a Tuesday session is 1.' },
        after_days: { type: 'integer', description: 'Whole days after the session its After rituals go out; 0 is when the session is saved.' }
      },
      required: ['system_name', 'repeats']
    }
  },
  {
    name: 'propose_new_team',
    description: 'Propose a new team with its people, when the same people keep getting together. Anyone can start a team.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        name: { type: 'string' },
        purpose: { type: 'string' },
        people_names: { type: 'array', items: { type: 'string' }, description: 'Exactly as in PEOPLE.' },
        reason: { type: 'string' }
      },
      required: ['name', 'people_names', 'reason']
    }
  }
];

/** The person tells Miles what they saw; the card opens the Recognize form, filled in. They post it. */
export const RECOGNIZE_TOOL = {
  name: 'propose_recognition',
  description: 'Draft a recognition for someone from what the person says they saw them do. Use when they say what a colleague did well, or ask to thank or recognize someone. It opens in the Recognize form for them to check and post; nothing is posted by you. Use only what they said, in their words.',
  input_schema: {
    type: 'object', additionalProperties: false,
    properties: {
      to_name: { type: 'string', description: 'Who did it, exactly as in PEOPLE.' },
      title: { type: 'string', description: 'What they did, in under 12 words.' },
      body: { type: 'string', description: 'What happened and why it mattered, one to three short sentences, only from what the person said.' },
      behavior_number: { type: 'integer', description: 'The number of the behavior it shows. Leave out if none clearly fits.' }
    },
    required: ['to_name', 'title', 'body']
  }
};

/** Read-only: Miles looks up the org's history and gets the matching records back as text. */
export const SEARCH_TOOL = {
  name: 'search_history',
  description: "Search the org's history (session recaps and notes, decisions and other items, open or closed, notices, stories, recognition and awards, archived teams included) for a few words. Returns the matching records with their dates. Use before answering a question about what happened, was decided or was learned.",
  input_schema: {
    type: 'object', additionalProperties: false,
    properties: { words: { type: 'string', description: 'A few key words, for example "SOC 2 report" or "results night".' } },
    required: ['words']
  }
};

export function editRules(ctx: any) {
  const can = [
    ctx.canEdit ? 'change behaviors and rituals (propose_behavior_edit, propose_ritual_edit)' : null,
    'change items they own or created (propose_item_update)',
    ctx.canEdit ? 'change any item in the org' : null,
    'create commitments, issues, rocks and decisions (propose_new_item)',
    'draft a recognition for a colleague (propose_recognition)',
    'propose a change to a behavior, ritual or system (propose_change)',
    ctx.canEnterNumbers ? `enter a weekly number for ${ctx.canLead ? 'any measure' : 'measures they own'} (propose_measure_value)` : null,
    !ctx.canLead ? null : ctx.execute ? 'create themes, initiatives and measures (propose_new_theme, propose_new_initiative, propose_new_measure)' : 'create themes and initiatives (propose_new_theme, propose_new_initiative)',
    ctx.canEdit ? 'create behaviors (propose_new_behavior)' : null
  ].filter(Boolean).join('; ');
  return `- Making changes: you can't save anything yourself. When the person clearly asks for a change, or agrees to one you suggested, call the matching propose_ tool. It appears as a card they confirm with Save, and Undo stays available after. Propose only what they asked for, one tool call per change. When they ask for several changes at once ("mark all my commitments done"), call the tool once for each item in the same reply, up to ten, and say in one line what the cards do; if there are more than ten, do the first ten and say how many are left. Make a fresh card for every item the request covers, even if an earlier card in the conversation covered it, unless the record shows the change is already in place. If something essential is missing or ambiguous (which behavior, which item, a date), ask first instead of guessing.
- Weekly rock codes: a rock's THIS WEEK code is its own entry, separate from its latest code. When asked to code rocks for this week (set them all to G, carry their latest codes forward), make a card for every rock the request covers whose THIS WEEK is not coded yet or is coded differently, even when its latest code already matches. Never skip a rock because an earlier week has the same code.
${!ctx.execute ? '' : `- Weekly measure numbers: ${ctx.canEnterNumbers
    ? "when they state a measure's number, offer it with propose_measure_value, one card for each measure. Never guess a number, and if the unit or scale is unclear, ask. A number from a document or transcript is shown on a card, never taken as entered."
    : ctx.numbersViewOnly ? 'this organization is view only, so none can be entered.' : "only the measure's owner, or a leader, champion or admin, can enter one; say so."} A period's final value never changes this way: only Revise close changes it.\n`}- This person (role: ${ctx.role}) can: ${can}. If they ask for something outside that, don't call a tool; say who can (a champion or admin for behaviors and rituals, the item's owner for an item).`;
}

const ref8 = (s: any) => String(s ?? '').replace(/^\[\[\w:|\]\]$/g, '').trim().toLowerCase().slice(0, 8);
const byRef = (rows: any[], ref: any) => {
  const r = ref8(ref);
  return r.length >= 6 ? rows.find((x) => String(x.id).startsWith(r)) : undefined;
};
const person = (ctx: any, name: any) => {
  if (!name) return undefined;
  const n = String(name).trim().toLowerCase();
  const exact = ctx.people.find((p: any) => String(p.display_name).toLowerCase() === n);
  if (exact) return exact;
  const some = ctx.people.filter((p: any) => String(p.display_name).toLowerCase().includes(n));
  if (some.length === 1) return some[0];
  throw new Error(some.length ? `"${name}" matches more than one person; ask which.` : `No one called "${name}" is in the org.`);
};
const isDate = (d: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? ''));
const short = (s: any) => { const t = String(s ?? ''); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };

/** Turns one tool call into a card, or throws why it can't be one. */
export function resolveTool(name: string, a: any, ctx: any) {
  if (name === 'propose_recognition') {
    const p = person(ctx, a.to_name);
    if (!p) throw new Error('Say who it is for.');
    if (p.user_id === ctx.userId) throw new Error('Recognition goes to someone else.');
    const body = String(a.body ?? '').trim();
    const title = String(a.title ?? '').trim().slice(0, 90);
    if (!body || !title) throw new Error('It needs a title and what they did.');
    const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(a.behavior_number));
    return { type: 'recognition_new', seed: { recipientId: p.user_id, title, body, behaviorId: b?.id ?? null }, label: p.display_name, behaviorName: b ? `${String(b.number).padStart(2, '0')} ${b.title}` : null,
      summary: `A recognition for ${p.display_name}: ${short(title)}`, status: 'proposed' };
  }

  if (name === 'propose_change') {
    let r: any, label = '';
    if (a.about === 'behavior') {
      r = ctx.behaviors.find((x: any) => Number(x.number) === Number(a.behavior_number));
      if (!r) throw new Error(`There is no behavior ${a.behavior_number}.`);
      label = `${String(r.number).padStart(2, '0')} ${r.title}`;
    } else if (a.about === 'ritual') {
      r = byRef(ctx.rituals, a.ritual_ref);
      if (!r) throw new Error('That ritual reference is not in the record.');
      label = r.name;
    } else if (a.about === 'system') {
      const n = String(a.system_name ?? '').trim().toLowerCase();
      r = (ctx.systems ?? []).find((x: any) => String(x.name).toLowerCase() === n);
      if (!r) throw new Error(`There is no system called "${a.system_name}".`);
      label = r.name;
    } else throw new Error('Proposals here are about a behavior, a ritual, or a system.');
    const open = (ctx.openProposals ?? []).filter((p: any) => p.kind === a.about && p.record_id === r.id);
    if (a.covered_by) {
      const p = open.find((x: any) => String(x.id) === String(a.covered_by));
      if (!p) throw new Error('That proposal is not open on this record.');
      const body = String(a.comment ?? '').trim();
      if (!body) throw new Error('Say what their view is.');
      return { type: 'proposal_comment', kind: a.about, id: r.id, proposal: p.id, on: p.short, body: `On “${p.short}”: ${body}`, label, summary: `A comment on ${label}`, status: 'proposed' };
    }
    if (open.length && !a.none_covers) {
      throw new Error(`Open proposals on ${label}: ${open.map((p: any) => `(${p.id}) “${p.short}”: ${String(p.body).slice(0, 200)}`).join(' | ')}. If one covers the concern, offer to add their view to it as a comment (covered_by, comment). If none does, call again with none_covers true.`);
    }
    const wording = String(a.wording ?? '').trim();
    const title = String(a.title ?? '').trim().slice(0, 90);
    if (!wording || !title) throw new Error('It needs a title and the proposed wording.');
    return { type: 'proposal', kind: a.about, id: r.id, title, wording, reason: a.reason ?? '', label, summary: `A proposal on ${label}: ${short(title)}`, status: 'proposed' };
  }

  if (name === 'propose_behavior_edit') {
    if (!ctx.canEdit) throw new Error('Only a champion or admin can change behaviors.');
    const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(a.behavior_number));
    if (!b) throw new Error(`There is no behavior ${a.behavior_number}.`);
    if (!BEHAVIOR_FIELDS.includes(a.field)) throw new Error('That part of a behavior cannot be changed.');
    const to = String(a.new_text ?? '').trim();
    if (!to) throw new Error('The new text is empty.');
    if (to === (b[a.field] ?? '')) throw new Error('That is already what it says.');
    return {
      type: 'behavior', id: b.id, field: a.field, from: b[a.field] ?? '', to, reason: a.reason ?? '',
      label: `${String(b.number).padStart(2, '0')} ${b.title}`, fieldName: FIELD_NAMES[a.field],
      summary: `Change the ${FIELD_NAMES[a.field]} of ${b.number} ${b.title}`, status: 'proposed'
    };
  }

  if (name === 'propose_ritual_edit') {
    if (!ctx.canEdit) throw new Error('Only a champion or admin can change rituals.');
    const r = byRef(ctx.rituals, a.ritual_ref);
    if (!r) throw new Error('That ritual reference is not in the record.');
    if (!RITUAL_FIELDS.includes(a.field)) throw new Error('That part of a ritual cannot be changed.');
    const to = String(a.new_text ?? '').trim();
    if (!to) throw new Error('The new text is empty.');
    return {
      type: 'ritual', id: r.id, field: a.field, from: r[a.field] ?? '', to, reason: a.reason ?? '',
      label: r.name, fieldName: FIELD_NAMES[a.field], summary: `Change the ${FIELD_NAMES[a.field]} of ${r.name}`, status: 'proposed'
    };
  }

  if (name === 'propose_item_update') {
    const i = byRef(ctx.items, a.item_ref);
    if (!i) throw new Error('That item reference is not one this person can see.');
    const mayChange = ctx.canEdit || i.owner_id === ctx.userId || i.created_by === ctx.userId || (i.kind === 'goal' && ctx.canLead);
    if (!mayChange) throw new Error("Only the item's owner, its creator, or an admin can change it.");
    const changes: Record<string, any> = {}, before: Record<string, any> = {}, said: string[] = [];
    if (a.state) {
      if (!(STATES[i.kind] ?? []).includes(a.state)) throw new Error(`A ${i.kind} can't be ${a.state}.`);
      if (a.state !== i.state) { changes.state = a.state; before.state = i.state; said.push(a.state === 'open' ? 'reopen it' : `mark it ${a.state}`); }
    }
    if (a.due_on) {
      if (!isDate(a.due_on)) throw new Error('Dates must be YYYY-MM-DD.');
      if (a.due_on !== i.due_on) { changes.due_on = a.due_on; before.due_on = i.due_on; said.push(`move it to ${a.due_on}`); }
    }
    if (a.owner_name) {
      const p = person(ctx, a.owner_name);
      if (p.user_id !== i.owner_id) { changes.owner_id = p.user_id; before.owner_id = i.owner_id; said.push(`give it to ${p.display_name}`); }
    }
    if (a.title && a.title.trim() !== i.title) { changes.title = a.title.trim(); before.title = i.title; said.push('rename it'); }
    // A week code is compared with this week's code, so carrying the latest code into a new week works.
    const thisWeekCode = ctx.thisWeekCodes?.get(i.id) ?? '';
    if (a.week_code && i.kind === 'rock' && a.week_code !== thisWeekCode) {
      changes.week_code = a.week_code; before.week_code = thisWeekCode;
      said.push(`code it ${{ G: 'on schedule', Y: 'at risk', R: 'blocked', C: 'complete', D: 'dropped' }[a.week_code as 'G']} this week`);
    }
    if (a.theme_ref) {
      const t = byRef(ctx.themes, a.theme_ref);
      if (!t) throw new Error('That theme reference is not in the record.');
      if (t.id !== i.theme_id) { changes.theme_id = t.id; before.theme_id = i.theme_id; said.push(`put it under ${t.title}`); }
    }
    if (!said.length) throw new Error('Nothing would change.');
    return {
      type: 'item_update', id: i.id, kind: i.kind, label: i.title, changes, before,
      summary: `${i.title}: ${said.join(', ')}`, status: 'proposed'
    };
  }

  if (name === 'propose_new_item') {
    if (!KINDS.includes(a.kind)) throw new Error('Unknown kind.');
    if (a.kind === 'goal' && !ctx.canLead) throw new Error('Only leaders, champions, and admins create goals.');
    const title = String(a.title ?? '').trim();
    if (!title) throw new Error('It needs a title.');
    if (a.kind === 'commitment' && !isDate(a.due_on)) throw new Error('A commitment needs a date (YYYY-MM-DD). Ask for one.');
    const row: Record<string, any> = {
      kind: a.kind, title, source: 'coach',
      level: a.visibility ?? 'org'
    };
    if (a.due_on && isDate(a.due_on)) row.due_on = a.due_on;
    const owner = a.owner_name ? person(ctx, a.owner_name) : null;
    row.owner_id = owner?.user_id ?? ctx.userId;
    if (a.initiative_ref) {
      const n = byRef(ctx.initiatives, a.initiative_ref);
      if (!n) throw new Error('That initiative reference is not in the record.');
      row.initiative_id = n.id; row.theme_id = n.theme_id;
    } else if (a.theme_ref) {
      const t = byRef(ctx.themes, a.theme_ref);
      if (!t) throw new Error('That theme reference is not in the record.');
      row.theme_id = t.id;
    }
    if (a.parent_ref) {
      const p = byRef(ctx.items, a.parent_ref);
      if (!p) throw new Error('That item reference is not one this person can see.');
      row.parent_id = p.id;
    }
    if (a.kind === 'issue') row.issue_type = a.issue_type ?? 'blocker';
    if (a.kind === 'issue' && a.priority) row.priority = { H: 1, M: 2, L: 3 }[a.priority as 'H'] ?? null;
    if (a.kind === 'rock' && a.done_means) row.done_means = String(a.done_means).trim();
    if (['issue', 'commitment'].includes(a.kind) && a.measure_ref) {
      const m = (ctx.measures ?? []).find((x: any) => String(x.name).toLowerCase() === String(a.measure_ref).trim().toLowerCase());
      if (!m) throw new Error('That measure is not in the record.');
      row.measure_id = m.id; row.theme_id = row.theme_id ?? m.theme_id;
    }
    if (a.details) {
      // Stored text is read by people, so refs become names; behaviors named become tags.
      const tagged = new Set<string>();
      row.body = String(a.details)
        .replace(/\[\[b:\s*(\d+)\]\]/g, (m: string, n: string) => {
          const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(n));
          if (!b) return m;
          tagged.add(b.id);
          return `${b.number} ${b.title}`;
        })
        .replace(/\[\[(r|i|t|n):\s*([0-9a-f]+)\]\]/gi, (m: string, k: string, ref: string) => {
          const rows = { r: ctx.rituals, i: ctx.items, t: ctx.themes, n: ctx.initiatives }[k.toLowerCase() as 'r'] ?? [];
          const x = byRef(rows, ref);
          return x ? (x.name ?? x.title) : m;
        });
      if (tagged.size && ['decision', 'commitment', 'issue', 'rock', 'goal'].includes(a.kind)) row.behavior_ids = [...tagged];
    }
    if (a.kind === 'decision' && Array.isArray(a.value_names)) {
      const ids = a.value_names.map((v: string) => (ctx.values ?? []).find((x: any) => x.name.toLowerCase() === String(v).trim().toLowerCase())?.id).filter(Boolean);
      if (ids.length) row.value_ids = [...new Set(ids)];
    }
    const who = owner ? `, owned by ${owner.display_name}` : '';
    return {
      type: 'item_new', row, label: title,
      summary: `New ${a.kind}: ${short(title)}${row.due_on ? `, due ${row.due_on}` : ''}${who}`, status: 'proposed'
    };
  }

  const ownerOf = (n: any) => (n ? person(ctx, n) : null);

  if (name === 'propose_new_theme') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins create themes.');
    const title = String(a.title ?? '').trim();
    if (!title) throw new Error('It needs a title.');
    if (ctx.themes.some((t: any) => t.title.toLowerCase() === title.toLowerCase())) throw new Error('A theme with that name already exists.');
    const o = ownerOf(a.owner_name);
    const row = { title, success_outcome: a.success_outcome ?? null, description: a.description ?? null, owner_id: o?.user_id ?? ctx.userId };
    return { type: 'theme_new', row, label: title, summary: `New theme: ${short(title)}`, status: 'proposed' };
  }

  if (name === 'propose_new_initiative') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins create initiatives.');
    const t = byRef(ctx.themes, a.theme_ref);
    if (!t) throw new Error('That theme reference is not in the record.');
    const title = String(a.title ?? '').trim();
    if (!title) throw new Error('It needs a title.');
    const o = ownerOf(a.owner_name);
    // It joins the current year, or the one planned ahead when asked for. The calendar year alone could name a year already closed.
    const years = (ctx.versions ?? []).filter((x: any) => x.scope === 'rocks' && x.kind === 'year');
    const yv = years.find((x: any) => x.status === 'ahead' && Number(String(x.fiscal_start).slice(0, 4)) === Number(a.year)) ?? years.find((x: any) => x.status === 'current');
    const year = yv ? Number(String(yv.fiscal_start).slice(0, 4)) : Number(a.year) || new Date().getFullYear();
    const row = { theme_id: t.id, title, done_means: a.done_means ?? null, year, ...(yv ? { version_id: yv.id } : {}), owner_id: o?.user_id ?? ctx.userId };
    return { type: 'initiative_new', row, label: title, themeTitle: t.title, summary: `New initiative under ${t.title}: ${short(title)}`, status: 'proposed' };
  }

  const HORIZON: Record<string, string> = { quarter: 'quarter', year: 'year', three_year: '3-year' };
  const versionOf = (horizon: string, which = 'current') => {
    const v = (ctx.versions ?? []).find((x: any) => x.scope === 'measures' && x.kind === horizon && x.status === which);
    if (!v) throw new Error(`There is no ${which === 'ahead' ? 'planned-ahead' : 'current'} ${HORIZON[horizon] ?? horizon} version for measures. ${which === 'ahead' ? 'Plan one ahead on the Measures screen first.' : ''}`);
    return v;
  };
  const bandsOf = (b: any) => {
    const out: Record<string, number> = {};
    for (const k of ['threshold', 'target', 'stretch']) if (b?.[k] !== undefined && b?.[k] !== null && !Number.isNaN(Number(b[k]))) out[k] = Number(b[k]);
    return out;
  };

  if (name === 'propose_measure_bands') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins set bands.');
    const m = byRef(ctx.measures, a.measure_ref);
    if (!m) throw new Error('That measure reference is not in the record.');
    const v = versionOf(a.horizon, a.which === 'ahead' ? 'ahead' : 'current');
    const was = (ctx.goals ?? []).find((g: any) => g.measure_id === m.id && g.version_id === v.id) ?? {};
    const before = { threshold: was.threshold ?? null, target: was.target ?? null, stretch: was.stretch ?? null };
    const bands = { ...before, ...bandsOf(a) };
    if (['threshold', 'target', 'stretch'].every((k) => (bands as any)[k] === (before as any)[k])) throw new Error('Nothing would change.');
    const label = v.name || `${HORIZON[a.horizon]} from ${v.fiscal_start}`;
    return { type: 'bands', measureId: m.id, versionId: v.id, label: m.name, versionLabel: label, direction: m.direction, bands, before,
      summary: `${short(m.name)}: ${HORIZON[a.horizon]} bands ${bands.threshold ?? '–'} / ${bands.target ?? '–'} / ${bands.stretch ?? '–'}`, status: 'proposed' };
  }

  if (name === 'propose_measure_value') {
    if (!ctx.execute || ctx.numbersViewOnly) throw new Error('Execute is off or view only for this organization, so no numbers can be entered.');
    const all = ctx.allMeasures ?? ctx.measures ?? [];
    const said = String(a.measure_ref ?? '').trim().toLowerCase();
    const named = all.filter((x: any) => String(x.name).trim().toLowerCase() === said);
    // A current measure wins over an archived one of the same name.
    const same = named.filter((x: any) => x.active !== false).length ? named.filter((x: any) => x.active !== false) : named;
    const list = (xs: any[]) => xs.map((x) => `[[m:${String(x.id).slice(0, 8)}]] ${x.name}`).join(', ');
    if (same.length > 1) throw new Error(`More than one measure is called that: ${list(same)}. Ask which one they mean.`);
    const near = same.length ? [] : all.filter((x: any) => said.length > 2 && String(x.name).toLowerCase().includes(said));
    const m = same[0] ?? byRef(all, a.measure_ref);
    if (!m) throw new Error(near.length ? `No measure is called exactly that. Ask whether they mean ${list(near)}.` : 'That measure is not in the record.');
    if (!ctx.canLead && m.owner_id !== ctx.userId) throw new Error(`Only ${m.name}'s owner, or a leader, champion or admin, can enter its numbers.`);
    const value = measureNumber(a.value, m.unit);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });   // the portal's day
    if (a.week && !isDate(a.week)) throw new Error('Dates must be YYYY-MM-DD.');
    const friday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + ((5 - x.getUTCDay() + 7) % 7)); return x.toISOString().slice(0, 10); };
    const week = friday(a.week || today);
    const v: any = measureWeek(m, week, ctx.measureQuarters, friday(today));
    const was = (ctx.values ?? []).find((x: any) => x.measure_id === m.id && x.week_ending === week)?.value;
    const from = was === undefined || was === null ? null : Number(was);
    if (from === value) throw new Error(`${m.name} already has ${value} for the week ending ${week}.`);
    const period = v && v.status === 'closed' ? quarterName(v, ctx.fiscalYearStart) : null;
    return { type: 'measure_value', measureId: m.id, label: m.name, unit: m.unit ?? null, week, from, to: value, period,
      summary: `${short(m.name)}: ${value} for the week ending ${week}${period ? ` (${period})` : ''}`, status: 'proposed' };
  }

  if (name === 'propose_new_measure') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins create measures.');
    const n = String(a.name ?? '').trim();
    if (!n) throw new Error('It needs a name.');
    const t = a.theme_ref ? byRef(ctx.themes, a.theme_ref) : null;
    if (a.theme_ref && !t) throw new Error('That theme reference is not in the record.');
    const o = ownerOf(a.owner_name);
    const row = { name: n, theme_id: t?.id ?? null, unit: a.unit ?? null, direction: a.direction === 'down' ? 'down' : 'up', rollup: ['sum', 'avg', 'last'].includes(a.rollup) ? a.rollup : 'last', note: a.note ?? null, owner_id: o?.user_id ?? ctx.userId };
    // Bands that come with it, per horizon, for the current versions.
    const goals = (Array.isArray(a.bands) ? a.bands : []).map((b: any) => {
      const v = versionOf(b.horizon);
      return { versionId: v.id, horizon: b.horizon, versionLabel: v.name || HORIZON[b.horizon], bands: { threshold: null, target: null, stretch: null, ...bandsOf(b) } };
    }).filter((g: any) => Object.values(g.bands).some((x) => x !== null));
    return { type: 'measure_new', row, goals, label: n, themeTitle: t?.title ?? null, summary: `New measure: ${short(n)}${goals.length ? ' with bands' : ''}`, status: 'proposed' };
  }

  if (name === 'propose_new_behavior') {
    if (!ctx.canEdit) throw new Error('Only a champion or admin can create behaviors.');
    const title = String(a.title ?? '').trim();
    if (!title || !String(a.description ?? '').trim()) throw new Error('A behavior needs a title and a one-sentence description.');
    const valueIds = (Array.isArray(a.value_names) ? a.value_names : [])
      .map((v: string) => (ctx.values ?? []).find((x: any) => x.name.toLowerCase() === String(v).toLowerCase())?.id).filter(Boolean);
    const row = {
      title, description: a.description, hard_rule: a.hard_rule ?? null, failure_state: a.failure_state ?? null,
      quick_tip: a.quick_tip ?? null, valueIds,
      categories: SIX_CS.filter((c) => Array.isArray(a.categories) && a.categories.includes(c)),
      ...Object.fromEntries(['coaching_tips', 'teaching_points', 'questions'].map((k) => [k, (Array.isArray(a[k]) ? a[k] : []).map((x: any) => String(x).trim()).filter(Boolean).slice(0, 12)]))
    };
    return { type: 'behavior_new', row, label: title, summary: `New behavior: ${short(title)}`, status: 'proposed' };
  }

  const systemNamed = (n: any) => {
    const t = String(n ?? '').trim().toLowerCase();
    const sys = (ctx.systems ?? []).find((x: any) => String(x.name).toLowerCase() === t);
    if (!sys) throw new Error(`There is no system called "${n}". Use a name from SYSTEMS.`);
    return sys;
  };
  const meetingOf = (sysId: string) => (ctx.slots ?? []).filter((x: any) => x.system_category_id === sysId && x.part === 'meeting').sort((a: any, b: any) => a.position - b.position);
  const total = (slots: any[]) => slots.reduce((n: number, x: any) => n + (Number(x.minutes) || 0), 0);

  if (name === 'propose_comment') {
    const s = ctx.session;
    if (!s) throw new Error('Comments are added from the session itself: open it, then ask again.');
    if (s.status !== 'open') throw new Error('That session is closed, so comments can no longer be added.');
    const text = String(a.text ?? '').trim();
    if (!text) throw new Error('Say what the comment is.');
    if (text.length > 8000) throw new Error('That comment is too long; keep it under 8,000 characters.');
    const r = a.ritual_ref ? byRef(ctx.rituals, a.ritual_ref) : null;
    const rid = r?.id ?? (s.blocks.includes(s.on) ? s.on : s.blocks[0]);
    if (!rid || !s.blocks.includes(rid)) throw new Error("That ritual isn't in this session.");
    // What's saved now, for Undo; s.mine also holds this reply's earlier drafts.
    s.saved ??= { ...s.mine };
    const before = s.saved[rid] ?? null;
    const draft = s.mine?.[rid] ?? null;
    if (draft && draft.trim() === text) throw new Error('That is already your comment.');
    const rName = (ctx.rituals ?? []).find((x: any) => x.id === rid)?.name ?? 'the session';
    const label = s.about ? s.about.title : rName;
    s.mine[rid] = text;   // a second card in the same reply builds on this one
    return { type: 'session_comment', iterationId: s.id, ritualId: rid, label, before, text,
      summary: `${before ? 'Your comment, changed' : 'Your comment'} on ${label}`, status: 'proposed' };
  }

  if (name === 'propose_ritual_minutes') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins change agendas.');
    const r = byRef(ctx.rituals, a.ritual_ref);
    if (!r) throw new Error('That ritual reference is not in the record.');
    const to = Number(a.minutes);
    if (!Number.isInteger(to) || to < 0) throw new Error('Minutes must be a whole number.');
    const only = a.system_name ? systemNamed(a.system_name) : null;
    const rows = (ctx.slots ?? []).filter((x: any) => x.ritual_id === r.id && x.part === 'meeting' && (!only || x.system_category_id === only.id) && Number(x.minutes ?? -1) !== to)
      .map((x: any) => {
        const sys = (ctx.systems ?? []).find((y: any) => y.id === x.system_category_id);
        const t = total(meetingOf(x.system_category_id));
        return { id: x.id, system: sys?.name ?? 'a system', from: x.minutes ?? null, to, totalFrom: t, totalTo: t - (Number(x.minutes) || 0) + to };
      });
    if (!rows.length) throw new Error(only ? `${r.name} isn't on ${only.name}'s session agenda, or already has ${to} minutes.` : `${r.name} isn't on any session agenda, or already has ${to} minutes.`);
    return { type: 'ritual_minutes', label: r.name, rows, reason: a.reason ?? '', summary: `${r.name}: ${to} minutes in ${rows.length} ${rows.length === 1 ? 'system' : 'systems'}`, status: 'proposed' };
  }

  if (name === 'propose_agenda_order') {
    if (!ctx.canLead) throw new Error('Only leaders, champions, and admins change agendas.');
    const sys = systemNamed(a.system_name);
    const slots = meetingOf(sys.id);
    if (slots.length < 2) throw new Error(`${sys.name} has fewer than two rituals in its session.`);
    const picked: any[] = [];
    for (const ref of Array.isArray(a.order) ? a.order : []) {
      const r = byRef(ctx.rituals, ref);
      const slot = r && slots.find((x: any) => x.ritual_id === r.id);
      if (!slot) throw new Error(`[[r:${ref8(ref)}]] isn't in ${sys.name}'s session.`);
      if (!picked.includes(slot)) picked.push(slot);
    }
    const order = [...picked, ...slots.filter((x: any) => !picked.includes(x))];
    if (order.every((x: any, i: number) => x === slots[i])) throw new Error('That is already the order.');
    const nameOf = (x: any) => ctx.rituals.find((r: any) => r.id === x.ritual_id)?.name ?? 'a ritual';
    const positions = slots.map((x: any) => x.position).sort((p: number, q: number) => p - q);
    return {
      type: 'agenda_order', label: sys.name, reason: a.reason ?? '',
      rows: order.map((x: any, i: number) => ({ id: x.id, name: nameOf(x), minutes: x.minutes ?? null, from: x.position, to: positions[i] })),
      before: slots.map(nameOf), after: order.map(nameOf),
      summary: `${sys.name}: a new order`, status: 'proposed'
    };
  }

  if (name === 'propose_new_rhythm') {
    const sys = systemNamed(a.system_name);
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const hm = (t: any) => (/^\d{1,2}:\d{2}$/.test(String(t ?? '')) ? String(t).padStart(5, '0') : null);
    const team = a.team_name ? (ctx.teams ?? []).find((t: any) => String(t.name).toLowerCase() === String(a.team_name).trim().toLowerCase()) : null;
    if (a.team_name && !team) throw new Error(`There is no team called "${a.team_name}".`);
    const title = String(a.name ?? '').trim() || `${team ? `${team.name} ` : ''}${sys.name}`;
    const whole = (n: any) => (Number.isFinite(Number(n)) && n !== null && n !== '' ? Math.max(0, Math.round(Number(n))) : null);
    const people = team ? [] : [...new Set([ctx.userId, ...(Array.isArray(a.people_names) ? a.people_names : []).map((n: string) => person(ctx, n).user_id)])];
    const start = isDate(a.starts_on) ? a.starts_on : new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' });
    const onDay = a.weekday ? days.indexOf(a.weekday) : ['weekly', 'biweekly'].includes(a.repeats) ? new Date(`${start}T12:00:00Z`).getUTCDay() : ['monthly', 'quarterly', 'yearly'].includes(a.repeats) ? Number(start.slice(8, 10)) : null;
    const row = { name: title, system_category_id: sys.id, repeats: a.repeats, on_day: onDay, starts_on: start, starts_at: hm(a.starts_at), ends_at: hm(a.ends_at),
      facilitator_id: null, scribe: 'facilitator', visibility: 'org', audience: team ? 'team' : 'people', team_id: team?.id ?? null };
    const when = `${a.repeats === 'biweekly' ? 'every 2 weeks' : a.repeats}${a.weekday ? ` on ${a.weekday[0].toUpperCase()}${a.weekday.slice(1)}` : ''}${row.starts_at ? ` at ${clock(row.starts_at)}` : ''}`;
    return { type: 'rhythm_new', row, people, label: title, beforeDays: whole(a.before_days), afterDays: whole(a.after_days), systemName: sys.name, teamName: team?.name ?? null, when,
      peopleNames: people.map((id: string) => ctx.people.find((p: any) => p.user_id === id)?.display_name ?? 'someone'),
      summary: `New rhythm: ${short(title)}, ${when}`, status: 'proposed' };
  }

  if (name === 'propose_new_team') {
    const title = String(a.name ?? '').trim();
    if (!title) throw new Error('It needs a name.');
    if ((ctx.teams ?? []).some((t: any) => String(t.name).toLowerCase() === title.toLowerCase())) throw new Error(`There is already a team called ${title}.`);
    const people = [...new Set((Array.isArray(a.people_names) ? a.people_names : []).map((n: string) => person(ctx, n).user_id))];
    return { type: 'team_new', row: { name: title, purpose: a.purpose ?? null }, people, label: title, reason: a.reason ?? '',
      peopleNames: people.map((id: any) => ctx.people.find((p: any) => p.user_id === id)?.display_name ?? 'someone'),
      summary: `New team: ${short(title)} with ${people.length}`, status: 'proposed' };
  }

  throw new Error(`Unknown tool ${name}.`);
}
