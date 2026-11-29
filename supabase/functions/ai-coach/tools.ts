// supabase/functions/ai-coach/tools.ts
// What Miles can propose. A tool call never writes anything: it is checked,
// resolved to real records, and returned as a card. The person presses Save,
// and the change is made as them, under the same rules as any edit.

// deno-lint-ignore-file no-explicit-any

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
    description: 'Propose a new measure: a number tracked weekly until retired, under a theme. Leaders, champions and admins confirm it. Bands per period are set on the Measures screen.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        name: { type: 'string' },
        theme_ref: { type: 'string', description: 'The REF in [[t:REF]].' },
        unit: { type: 'string', description: '%, $M, people, days ...' },
        direction: { type: 'string', enum: ['up', 'down'], description: 'up when higher is better.' },
        note: { type: 'string', description: 'How it is counted.' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE; leave out for the person asking.' }
      },
      required: ['name']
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
        quick_tip: { type: 'string' },
        value_names: { type: 'array', items: { type: 'string' }, description: 'Names of existing values it serves.' }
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
    name: 'propose_item_update',
    description: 'Propose a change to one existing item (goal, rock, issue, commitment or decision): its state, due date, owner, title, the code for this week (rocks: G on schedule, Y issues, R blocked, C complete) or theme. Use when the person clearly says what to change on an item they own, created, or administer.',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        item_ref: { type: 'string', description: 'The REF in [[i:REF]].' },
        state: { type: 'string', enum: ['open', 'done', 'cancelled', 'dropped', 'solved'] },
        due_on: { type: 'string', description: 'YYYY-MM-DD' },
        owner_name: { type: 'string', description: 'Exactly as in PEOPLE.' },
        title: { type: 'string' },
        week_code: { type: 'string', enum: ['G', 'Y', 'R', 'C'], description: "A rock's code for this week." },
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
        visibility: { type: 'string', enum: ['person', 'team', 'org'], description: 'org (everyone in the org) by default; narrower only when asked.' }
      },
      required: ['kind', 'title']
    }
  },
  ...STRATEGY_TOOLS
];

export function editRules(ctx: any) {
  const can = [
    ctx.canEdit ? 'change behaviors and rituals (propose_behavior_edit, propose_ritual_edit)' : null,
    'change items they own or created (propose_item_update)',
    ctx.canEdit ? 'change any item in the org' : null,
    'create commitments, issues, rocks and decisions (propose_new_item)',
    ctx.canLead ? 'create themes, initiatives and measures (propose_new_theme, propose_new_initiative, propose_new_measure)' : null,
    ctx.canEdit ? 'create behaviors (propose_new_behavior)' : null
  ].filter(Boolean).join('; ');
  return `- Making changes: you can't save anything yourself. When the person clearly asks for a change, or agrees to one you suggested, call the matching propose_ tool. It appears as a card they confirm with Save, and Undo stays available after. Propose only what they asked for, one tool call per change, then say in one short line what the card does. If something essential is missing or ambiguous (which behavior, which item, a date), ask first instead of guessing.
- This person (role: ${ctx.role}) can: ${can}. If they ask for something outside that, don't call a tool; say who can (a champion or admin for behaviors and rituals, the item's owner for an item).`;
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
    if (!mayChange) throw new Error("Only the item's owner, its creator or an admin can change it.");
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
    if (a.week_code && i.kind === 'rock' && a.week_code !== i.status_code) {
      changes.week_code = a.week_code; before.week_code = '';
      said.push(`code it ${{ G: 'on schedule', Y: 'issues', R: 'blocked', C: 'complete' }[a.week_code as 'G']} this week`);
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
    if (a.kind === 'goal' && !ctx.canLead) throw new Error('Only leaders, champions and admins create goals.');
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
      if (tagged.size && ['decision', 'commitment'].includes(a.kind)) row.behavior_ids = [...tagged];
    }
    const who = owner ? `, owned by ${owner.display_name}` : '';
    return {
      type: 'item_new', row, label: title,
      summary: `New ${a.kind}: ${short(title)}${row.due_on ? `, due ${row.due_on}` : ''}${who}`, status: 'proposed'
    };
  }

  const ownerOf = (n: any) => (n ? person(ctx, n) : null);

  if (name === 'propose_new_theme') {
    if (!ctx.canLead) throw new Error('Only leaders, champions and admins create themes.');
    const title = String(a.title ?? '').trim();
    if (!title) throw new Error('It needs a title.');
    if (ctx.themes.some((t: any) => t.title.toLowerCase() === title.toLowerCase())) throw new Error('A theme with that name already exists.');
    const o = ownerOf(a.owner_name);
    const row = { title, success_outcome: a.success_outcome ?? null, description: a.description ?? null, owner_id: o?.user_id ?? ctx.userId };
    return { type: 'theme_new', row, label: title, summary: `New theme: ${short(title)}`, status: 'proposed' };
  }

  if (name === 'propose_new_initiative') {
    if (!ctx.canLead) throw new Error('Only leaders, champions and admins create initiatives.');
    const t = byRef(ctx.themes, a.theme_ref);
    if (!t) throw new Error('That theme reference is not in the record.');
    const title = String(a.title ?? '').trim();
    if (!title) throw new Error('It needs a title.');
    const o = ownerOf(a.owner_name);
    const row = { theme_id: t.id, title, done_means: a.done_means ?? null, year: Number(a.year) || new Date().getFullYear(), owner_id: o?.user_id ?? ctx.userId };
    return { type: 'initiative_new', row, label: title, themeTitle: t.title, summary: `New initiative under ${t.title}: ${short(title)}`, status: 'proposed' };
  }

  if (name === 'propose_new_measure') {
    if (!ctx.canLead) throw new Error('Only leaders, champions and admins create measures.');
    const n = String(a.name ?? '').trim();
    if (!n) throw new Error('It needs a name.');
    const t = a.theme_ref ? byRef(ctx.themes, a.theme_ref) : null;
    if (a.theme_ref && !t) throw new Error('That theme reference is not in the record.');
    const o = ownerOf(a.owner_name);
    const row = { name: n, theme_id: t?.id ?? null, unit: a.unit ?? null, direction: a.direction === 'down' ? 'down' : 'up', note: a.note ?? null, owner_id: o?.user_id ?? ctx.userId };
    return { type: 'measure_new', row, label: n, themeTitle: t?.title ?? null, summary: `New measure: ${short(n)}`, status: 'proposed' };
  }

  if (name === 'propose_new_behavior') {
    if (!ctx.canEdit) throw new Error('Only a champion or admin can create behaviors.');
    const title = String(a.title ?? '').trim();
    if (!title || !String(a.description ?? '').trim()) throw new Error('A behavior needs a title and a one-sentence description.');
    const valueIds = (Array.isArray(a.value_names) ? a.value_names : [])
      .map((v: string) => (ctx.values ?? []).find((x: any) => x.name.toLowerCase() === String(v).toLowerCase())?.id).filter(Boolean);
    const row = {
      title, description: a.description, hard_rule: a.hard_rule ?? null, failure_state: a.failure_state ?? null,
      quick_tip: a.quick_tip ?? null, valueIds
    };
    return { type: 'behavior_new', row, label: title, summary: `New behavior: ${short(title)}`, status: 'proposed' };
  }

  throw new Error(`Unknown tool ${name}.`);
}

/* ------------------------------------------------------------ drafting a new item */

export const DRAFT_TOOL = {
  name: 'fill_item',
  description: 'Fill in the fields of the new item the person is creating. They review everything before saving.',
  input_schema: {
    type: 'object', additionalProperties: false,
    properties: {
      title: { type: 'string', description: 'One line.' },
      details: { type: 'string', description: 'Plain text; short paragraphs or "- " bullets.' },
      owner_name: { type: 'string', description: 'Exactly as in PEOPLE.' },
      due_on: { type: 'string', description: 'YYYY-MM-DD, for a commitment or rock.' },
      done_means: { type: 'string', description: 'Rocks: one measurable sentence.' },
      initiative_ref: { type: 'string', description: 'Rocks: the REF in [[n:REF]].' },
      theme_ref: { type: 'string', description: 'The REF in [[t:REF]].' },
      parent_ref: { type: 'string', description: 'Commitments: the rock, issue or decision it serves, [[i:REF]]. Decisions: the issue it solves.' },
      issue_type: { type: 'string', enum: ['blocker', 'idea', 'insight'] },
      behavior_number: { type: 'integer', description: 'The behavior it serves, [[b:N]].' }
    },
    required: ['title']
  }
};

/** The draft as form fields, with names and refs turned into ids. Unknown refs are left out. */
/** Plain text for people: refs become names, bold marks go. */
export function cleanRefs(text: string, ctx: any) {
  return String(text ?? '')
    .replace(/\[\[b:\s*(\d+)\]\]/g, (m: string, n: string) => { const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(n)); return b ? `${b.number} ${b.title}` : m; })
    .replace(/\[\[(r|i|t|n):\s*([0-9a-f]+)\]\]/gi, (m: string, k: string, ref: string) => {
      const rows = ({ r: ctx.rituals, i: ctx.items, t: ctx.themes, n: ctx.initiatives } as any)[k.toLowerCase()] ?? [];
      const x = byRef(rows, ref); return x ? (x.name ?? x.title) : m;
    })
    .replace(/\*\*/g, '');
}

export function resolveDraft(kind: string, a: any, ctx: any) {
  const f: Record<string, any> = { title: String(a.title ?? '').trim() };
  const clean = (t: string) => String(t)
    .replace(/\[\[b:\s*(\d+)\]\]/g, (m: string, n: string) => { const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(n)); return b ? `${b.number} ${b.title}` : m; })
    .replace(/\[\[(r|i|t|n):\s*([0-9a-f]+)\]\]/gi, (m: string, k: string, ref: string) => {
      const rows = ({ r: ctx.rituals, i: ctx.items, t: ctx.themes, n: ctx.initiatives } as any)[k.toLowerCase()] ?? [];
      const x = byRef(rows, ref); return x ? (x.name ?? x.title) : m;
    });
  if (a.details) f.body = clean(a.details);
  if (a.owner_name) { try { f.owner_id = person(ctx, a.owner_name)?.user_id; } catch { /* leave the owner as is */ } }
  if (isDate(a.due_on) && ['commitment', 'rock'].includes(kind)) f.due_on = a.due_on;
  if (kind === 'rock' && a.done_means) f.done_means = clean(a.done_means);
  if (kind === 'rock' && a.initiative_ref) { const n = byRef(ctx.initiatives, a.initiative_ref); if (n) { f.initiative_id = n.id; f.theme_id = n.theme_id; } }
  if (!f.theme_id && a.theme_ref) {
    const t = byRef(ctx.themes, a.theme_ref);
    if (t) {
      f.theme_id = t.id;
      if (kind === 'rock' && !f.initiative_id) f.initiative_id = ctx.initiatives.find((i: any) => i.theme_id === t.id && i.is_default)?.id;
    }
  }
  if (a.parent_ref && ['commitment', 'decision'].includes(kind)) { const p = byRef(ctx.items, a.parent_ref); if (p) f.parent_id = p.id; }
  if (kind === 'issue' && a.issue_type) f.issue_type = a.issue_type;
  if (a.behavior_number) { const b = ctx.behaviors.find((x: any) => Number(x.number) === Number(a.behavior_number)); if (b) f.behavior_ids = [b.id]; }
  return f;
}
