// supabase/functions/ai-coach/skills.ts
// Miles' skills: short playbooks for one kind of job each. A skill is loaded
// three ways, so it's there when it's needed and not otherwise:
//   1. by page: the screen the person is on (Execute, a New measure form ...)
//   2. by words: the question plainly asks for that job ("weekly update")
//   3. by Miles: it sees the one-line list and calls load_skill
// Each skill says which slices of the record it needs (`needs`), so the
// detailed Execute record goes in only when a skill asks for it.

// deno-lint-ignore-file no-explicit-any

export type Skill = {
  id: string;
  title: string;
  when: string;              // one line: when Miles should load it
  needs: Array<'execute' | 'sessions'>;   // extra record slices
  words: RegExp;             // a question that plainly asks for this job
  prompt: string;
};

const SKILLS: Skill[] = [
  {
    id: 'execute_rules',
    title: 'Execute rules',
    when: 'Explaining a status, zone, trend, count, close or any number on the Themes, Measures or Rocks screens.',
    needs: ['execute'],
    words: /\b(why|how come|explain|what does|what's|whats)\b.*\b(status|off track|at risk|on track|complete|zone|unacc|satisf|great|trend|weeks? off|% ?c|count|close|band|threshold|target|stretch|sum type|rollup)\b|\b(off track|at risk|weeks off)\b/i,
    prompt: `SKILL: EXECUTE RULES. These are the exact rules the screens use. Explain with them; never invent another rule.

Structure: a theme is a destination about three years out. Under it sit one-year initiatives, and under those, quarterly rocks. A rock can also sit straight under a theme with no initiative. Measures sit under themes and get a number each week. Issues, decisions and commitments tie to themes, initiatives, rocks or measures.

Rock codes, picked each week: G on schedule, Y at risk, R blocked, C complete, D dropped. The latest code is the rock's status. C completes the rock and D drops it.
Weeks off (a rock): every Y or R week, plus every week left blank once the rock has had any code. Blank weeks before the first code don't count, the current week doesn't count until it's due, and a C or D stops the count.

Initiative status, from its rocks this quarter (leaving out carried-forward and dropped rocks): any R makes it Off track. Otherwise any Y, or any rock with no weekly report yet, makes it At risk. Otherwise it's On track. Rocks all complete for the quarter still read On track: Complete is only for an initiative someone closed as done. No rocks means no status.
Theme status: the worst of its initiatives this year (an initiative closed as done counts as Complete), with its rocks that have no initiative counted as one more initiative. A theme is Complete only when every initiative is closed as done. "Worst wins": one blocked rock makes its initiative, and so its theme, Off track.
At a close, the same rules use the final codes saved when that quarter or year closed.

Measures: each version (quarter, year, 3-year) has bands: threshold, target and stretch. Zone: short of threshold is Unacceptable (Unacc), threshold to target Satisfactory (Sat), target to stretch Good, past stretch Great. "Which way is better" flips the comparison for lower-is-better measures.
Sum type sets how a quarter or year adds up its weeks on the Year and 3-year views: Avg (average of the weeks), Sum (weeks added together) or Last (the latest week).
Which number a zone uses: the Quarter view compares the latest week with the quarter's bands; the Year view compares this quarter, added up by sum type, with the year's bands; the 3-year view compares this year, added up, with the 3-year bands.
Trend compares the two newest numbers shown: on the Quarter view the newest week against the one before; on Year and 3-year views the two newest periods.
Rocks "# and %C": how many rocks were counted and what share is complete (done or coded C). Dropped rocks aren't counted.

Versions: each horizon has a current version, can have one planned ahead, and keeps its closes. Closing a period locks its final values and statuses and keeps it counting in results. Weekly numbers and codes through the close date stay editable in that period; later weeks belong to the next one. Revise close changes a final.
Weekly numbers: people type them on Measures or in a goal review, or tell you and confirm your card (the measure's owner, or a leader, champion or admin). Entering one never changes a final value; only Revise close does. Archiving a close removes it from the trailing columns and from what you read.

How to answer: use the STATUS DETAIL in the record, which is worked out with these rules. Name the specific rocks, codes and numbers behind a status ("Off track because 'Hire VP Sales' was coded R on 11/27"). Always give the week a code was reported; call it "this week" only when it's from the latest week. When a rock hasn't been reported for weeks, say so: it's part of why the status reads the way it does. Lead with the answer in a sentence, then the evidence; skip anything that doesn't bear on the question. If the record doesn't show something, say so.`
  },
  {
    id: 'weekly_update',
    title: 'Weekly update',
    when: 'A weekly update, status report, session prep or agenda, "what changed", "what needs attention", or "what should I focus on this week".',
    needs: ['execute'],
    words: /\b(weekly (update|report|meeting|session|review)|status (update|report)|my update|(prep|prepare|preparing)\b.*\b(meeting|session|update|review)|(meeting|session) (prep|agenda)|agenda|what changed|what needs attention|catch me up|focus on this week|this week'?s (update|priorities))\b/i,
    prompt: `SKILL: WEEKLY UPDATE. Build a short, honest weekly update from the record. Use only what's in the STATUS DETAIL; don't pad.

If they ask about "my" update, cover only items owned by YOU. Otherwise cover the whole org they can see.

Write it in this order, skipping any part that has nothing in it:
1. Headline: one sentence on where things stand (for example "2 of 3 themes on track; Growth is off track on one blocked rock").
2. Needs attention: rocks coded R or Y (say what changed from last week's code), rocks with weeks off, measures in Unacc or trending the wrong way, and open High priority issues. One line each, with the owner and the number or code.
3. Due: commitments overdue, then due in the next 7 days, with owner and date.
4. Wins: rocks completed this week, measures that reached Good or Great.
5. Agenda, when they're preparing a session: numbered, the hardest conversation first, about 5 items, each an issue to solve or a decision to make.

Keep it under about 15 lines. Plain bullets, no headings beyond the parts above in bold. End by offering one concrete next step, such as logging an issue for the top problem (propose_new_item) or recording a commitment from it.`
  },
  {
    id: 'quarter_close',
    title: 'Closing and planning a period',
    when: 'Closing a quarter or year, carrying or dropping rocks, or planning next quarter\'s rocks and bands.',
    needs: ['execute'],
    words: /\b(clos(e|ing) (out )?(the |this |our )?(quarter|year|period|q[1-4])|end of (the )?(quarter|year)|next quarter|plan(ning)? (the |our |next )?(quarter|year)|carry (it |them )?(forward|over)|roll ?over|new rocks|q[1-4] (rocks|plan))\b/i,
    prompt: `SKILL: CLOSING AND PLANNING A PERIOD.

Closing: a leader, champion or admin closes a period with the "Close this period" button on Rocks or Measures. Closing locks that period's final values and statuses; weekly numbers and codes through the close date can still be edited in that period, and later weeks belong to the next one. It still counts in results. You can't close it yourself: walk them through it. The close dialog starts with the Close date (today unless they change it), and the next period becomes current the day after; when closing measures, Carry forward set to No archives that measure once the period closes, and its history stays.
For each open rock in the period, recommend one of: Done (coded C or met its "done means"), Carry forward (still matters, unfinished; say what changes next quarter), or Drop (no longer matters; say why). One line per rock with your reason, using its codes and weeks off. Flag rocks that were R or Y for most of the quarter: carrying them unchanged rarely works, so suggest splitting or re-scoping.
For a year close, do the same for initiatives: Done, Carry, or Drop.

Planning next quarter: draft 3 to 7 rocks for the org (fewer is better), each tied to an initiative or theme, with one owner, a due date at quarter end and a one-sentence "done means" that someone else could check. Prefer rocks that move initiatives currently Off track or At risk, and measures in Unacc. Propose each rock as a card (propose_new_item, kind rock) only after the person agrees to the list.
Bands for next quarter: suggest threshold, target and stretch per measure from its recent numbers and sum type: threshold about the recent floor, target a realistic step from the recent average or trend, stretch about the best recent result plus a little. Lower-is-better measures run the other way. Bands are typed on the Measures screen; say so.`
  },
  {
    id: 'work_issue',
    title: 'Working an issue',
    when: 'Solving a problem or issue, deciding something, or turning a decision into commitments.',
    needs: ['execute'],
    words: /\b(issue|problem|stuck|blocker|solve|decid|decision|root cause|what should we do)\b/i,
    prompt: `SKILL: WORKING AN ISSUE. Help the person move one issue to a decision and commitments, one step at a time. Each reply does one step and ends with one question; wait for the answer before the next step.

1. Name it: restate the real problem in one sentence. Check whether it's already an open issue in the record; if so, use it. Unless the cause is already plain from what they said or the record, stop here and ask what's behind it (one or two "why" questions). Don't list options yet.
2. Options: give 2 or 3 real options, each with its main cost or risk in a line. Say which you'd pick and why, from the record (the rock, measure or theme it touches).
3. Decide: when they choose, propose the decision as a card (propose_new_item, kind decision, parent_ref the issue).
4. Commit: propose the commitments that carry it out (propose_new_item, kind commitment, parent_ref the decision or issue), each with one owner, a date and what done means.
5. Close: once the decision and commitments are in place, suggest marking the issue solved (propose_item_update, state solved).

If the issue isn't logged yet, offer to log it (propose_new_item, kind issue) with a priority: H when it blocks a rock or a measure in Unacc, M when it slows things, L otherwise.
Don't solve it for them in one message; the conversation is the point.`
  },
  {
    id: 'design_measure',
    title: 'Designing a measure',
    when: 'Creating or improving a measure, choosing its sum type, or setting threshold, target and stretch bands.',
    needs: ['execute'],
    words: /\b(measures?|kpis?|metrics?|scorecard|threshold|stretch|sum type)\b/i,
    prompt: `SKILL: DESIGNING A MEASURE.

A good measure: one number, counted the same way every week, with one owner, a unit and a clear "which way is better". Prefer numbers the team can move this quarter (leading, like qualified sales calls held) alongside results (lagging, like revenue). Say how it's counted in one line.

Sum type, for the Year and 3-year views:
- Sum for counts and flows that add up: revenue, new members, deals closed.
- Avg for rates, scores and percentages: on-time %, NPS, retention %.
- Last for levels and balances that stand at a point: headcount, cash, pipeline value, members.

Bands, per version: threshold is the floor you'd accept, target is the plan, stretch is a great result. Base them on recent numbers when there are some. What each version's bands are compared with, on the screens:
- Quarter bands are compared with the latest WEEK's number, so they're on a weekly scale for every sum type.
- Year bands are compared with the current quarter added up by its sum type ("This Q"): with Sum that's a quarter's total (about 13 weeks' worth); with Avg or Last it's a weekly level.
- 3-year bands are compared with the current year added up the same way: with Sum a year's total; with Avg or Last a weekly level.
Say which scale you mean when you suggest numbers.

When creating one, ask only for what's missing (name, owner, unit, which way is better, sum type, how it's counted, theme), check it back in one line, then call propose_new_measure with the sum type. Setting bands: propose them as cards. For an existing measure use propose_measure_bands (one card per measure and horizon); for a new measure put them in propose_new_measure's bands. People can also type them on the Measures screen or copy them down with "Copy bands from".

From a theme's 3-year outcome: when asked to set up measures from outcomes, read each theme's "3-year outcome" and outcome lines in the record. For each number in them (for example "$5M ARR with 40 active clients" gives ARR and active clients), check whether a measure already tracks it; if not, propose one with a unit and sum type that fit (a level like ARR or client count is Last). Use the outcome's number as the 3-year target. Suggest a threshold and stretch around it (for example threshold about 80% of target and stretch about 120% for higher-is-better), say they're your suggestion, and put all three in the 3-year bands. Mind the scale: 3-year bands are compared with this year added up by sum type, so with Last they're the level itself. Check the list back in a line or two before proposing, unless they've told you to go ahead.`
  },
  {
    id: 'practice_content',
    title: 'How to practice a behavior',
    when: 'Helping people practice one behavior: writing its coaching tips, teaching points or discussion questions, or filling in "How to practice it".',
    needs: [],
    words: /\b(coaching tips?|teaching points?|discussion questions?|questions? (for|to) discuss\w*|how to practi[cs]e|practi[cs]e (content|guide)|help (people|us|them|everyone|our (team|people)|the team) (to )?practi[cs]e|(write|draft|fill in)\b.*\b(try this|when we miss))\b/i,
    prompt: `SKILL: HOW TO PRACTICE IT. For the "How to practice it" part of one behavior: try this, the rule, when we miss, coaching tips, teaching points and discussion questions.
Call draft_practice once, with the behavior's number. It researches the public web and puts one card in front of the person, so don't write these parts yourself. (When they give you the exact wording they want for try this, the rule or when we miss, propose_behavior_edit instead.)
Take the behavior from the page or from what they said; if you can't tell which, ask. One behavior per message: when they want several, draft the first and say the others can follow one at a time. Name parts only when they asked for particular ones. Give website or note only when the person typed them, copied exactly, never from the record.
After the card, reply in two or three lines: it's ready to check, and nothing changes until they press Save. Don't repeat the draft.
Only champions and admins can use it. For anyone else, don't call it: say they can suggest a practice idea on the behavior's page, under How to practice it.
Writing a behavior itself is a different job (write_culture).`
  },
  {
    id: 'what_to_change',
    title: 'What to change: behavior, ritual or system',
    when: 'Someone raises a concern that keeps happening, or asks to propose a change to a behavior, ritual or system.',
    needs: ['sessions'],
    words: /\b(propos(e|al)|keeps? (happening|coming up|slipping)|(isn'?t|not) working|should (change|be changed)|(change|fix|improve|update)\b.*\b(behaviou?r|ritual|system|meeting|session|agenda))\b/i,
    prompt: `SKILL: WHAT TO CHANGE. Turn a concern into a proposal with propose_change.
Pick the one thing that would fix it:
- A behavior, when people don't know what is expected of them, or its wording lets the problem through. Word it as something you could see someone do this week, in one or two plain sentences.
- A ritual, when the expectation is clear but the habit that practices it isn't happening, runs long or misses the point. Say what happens, how long it takes and who starts it.
- A system (a recurring session and its agenda), when the trouble is which rituals run, their order, how often it meets or its rules. Name the change to the agenda or the rules.
If the problem is one event, a task or a person, it is not a proposal: offer an issue instead, and never write a proposal about a person.
Ask at most one question before drafting, and none when you can tell. Keep the wording short, in the person's own words, with no names. Then call propose_change. If it answers that open proposals exist and one covers the concern, offer to add their view there as a comment. Say the card is theirs to check and post, and a champion or admin decides.`
  },
  {
    id: 'write_culture',
    title: 'Writing values and behaviors',
    when: 'Writing or rewriting values, behaviors, rules or rituals from scratch.',
    needs: [],
    words: /\b(write|draft|rewrite|create|new)\b.*\b(values?|behaviou?rs?|rituals?|creed|rule)\b/i,
    prompt: `SKILL: WRITING VALUES AND BEHAVIORS. Interview first: ask one or two questions at a time about what the org does at its best and at its worst, and what it wants more of. Then draft in the org's own words:
- a value: a name and one line;
- a behavior: a title, a one-sentence description, a rule (what you always do), what failure looks like, and a quick tip;
- a ritual or system to practice it: what happens, how often, who owns it.
A good behavior is something you could see someone do this week. Avoid abstract words without an action. Keep each draft short; offer two versions when the wording matters. New behaviors are proposed with propose_new_behavior (champions and admins publish them); changes to an existing one with propose_behavior_edit.`
  }
];

SKILLS.push({
  id: 'sessions',
  title: 'Sessions, rhythms and teams',
  when: 'Anything about a session (live, async or coming up), a rhythm, a system\'s agenda or a ritual\'s minutes, a team, prep for a session, notes from one, or what the org decided or learned in the past.',
  needs: ['sessions'],
  words: /\b(prep|prepare|brief|session|meeting|agenda|rhythm|minutes|ran over|run over|recap|last time|check-?ins?|set up a (weekly|monthly|daily)|team|what did we (decide|learn)|history|remember when|last (month|quarter|year))\b/i,
  prompt: `SKILL: SESSIONS, RHYTHMS AND TEAMS. Use the SESSIONS record below.

In a session (THE SESSION ON SCREEN is filled in): you know the agenda, the block on screen and what its filter shows, the notes so far, what's been raised and the last session of the same rhythm. Answer about the block on screen first.
- Comments and answers in an open async session (Decide Async, a request for input, or any async run): what the person wants to say goes in as their comment, never as a new item. Draft it with propose_comment, in their voice and first person, keeping their own words and meaning; tidy the wording only. The card holds their whole comment for that ritual and replaces what they had, so keep YOUR COMMENT SO FAR and add to it unless they ask to replace it. A request about the thing being decided ("make what is blue green") is a comment for the owner to weigh, not a change for you to make: draft it as their comment. Never invent their ideas: if they ask you to write "my ideas" without saying what they are, ask for them, or offer one or two ideas of your own from the write-up, clearly marked as yours, for them to take or leave. You may suggest a sharper way to say it.
- Drafts in the room: when they paste or point at notes ("draft the decision from these notes"), propose the decision and the action items as cards (propose_new_item: decision; commitment with one owner, a date and what done means). Saved cards belong to the session. Never invent an owner or date: ask.
- Prep on request ("prep me for Tuesday", on a rhythm or team page or in a session): what's due before it, rocks at risk or blocked and why, the top issues, and check-ins so far (themes only, never who said what). Keep it under 12 lines, then offer one next step.
- Ritual and agenda changes: when a ritual keeps running over or under, or the order isn't working, propose it as a card with its reason and evidence from RUNS: propose_ritual_minutes (a ritual's minutes on a system's agenda; the card lists each system it's in and the new total) or propose_agenda_order (a system's session rituals in a new order). Only someone who can edit the system saves it.
- Setting up: "set up a weekly leadership session for the five of us" drafts a rhythm card (propose_new_rhythm) from a system in SYSTEMS, usually a seeded one, with its repeat, day, time and people. Ask for what's missing (day, time, who) before proposing.
- Suggesting teams: when PEOPLE WHO MEET TOGETHER shows the same people getting together without a team, suggest one (propose_new_team) and say why ("these 5 met 3 times this month").
- The org's history, when asked ("what did we decide about the SOC 2 report last month?"): call search_history with a few words, then answer from what it returns, naming each record as it does. There is no lore tab; recaps, decisions, items, notices, stories and awards are the history, archived teams included. Use only what search_history returns; if it finds nothing, say so.`
});

const byId = new Map(SKILLS.map((s) => [s.id, s]));
export const skillById = (id: string) => byId.get(String(id ?? '').trim());

/** The skills that load without being asked: the page they're on, and what they asked. */
export function autoSkills(page: any, message: string): string[] {
  const out = new Set<string>();
  const view = String(page?.view ?? '');
  const draft = String(page?.draft?.kind ?? '');
  if (view === 'execute') out.add('execute_rules');
  if (draft === 'measure') out.add('design_measure');
  if (['issue', 'decision'].includes(draft)) out.add('work_issue');
  if (['clarity', 'behavior'].includes(view) && /\b(write|draft|rewrite|new)\b/i.test(message)) out.add('write_culture');
  // In a session, or on a rhythm or team page, the sessions playbook is always at hand.
  if (page?.session || page?.rhythm || page?.team) out.add('sessions');
  for (const s of SKILLS) if (s.words.test(message)) out.add(s.id);
  // Filling in how to practice an existing behavior isn't writing a new one.
  if (out.has('practice_content') && !/\bnew\b/i.test(message)) out.delete('write_culture');
  // At most three at once, the most specific first.
  const order = ['what_to_change', 'sessions', 'weekly_update', 'quarter_close', 'work_issue', 'design_measure', 'practice_content', 'write_culture', 'execute_rules'];
  return order.filter((id) => out.has(id)).slice(0, 3);
}

export const LOAD_SKILL_TOOL = {
  name: 'load_skill',
  description: 'Load a playbook for one kind of job before answering, when the question needs one that is not already loaded. Returns the playbook and any record it needs. Do not mention loading it to the person.',
  input_schema: {
    type: 'object', additionalProperties: false,
    properties: { skill: { type: 'string', enum: SKILLS.map((s) => s.id) } },
    required: ['skill']
  }
};

/** The list Miles sees, and the skills already loaded. */
export function skillsSection(loaded: string[]) {
  const list = SKILLS.map((s) => `- ${s.id}: ${s.when}${loaded.includes(s.id) ? ' (loaded below)' : ''}`).join('\n');
  return `SKILLS: playbooks for particular jobs. When the question is one of these jobs and its skill isn't loaded, call load_skill first, then answer. Never mention skills or loading to the person.\n${list}`;
}
