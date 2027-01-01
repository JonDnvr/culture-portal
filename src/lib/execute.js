/**
 * Execute (R8): themes, initiatives, outcomes and the items that carry the
 * work, plus the edits Miles proposes. Server only. Row level security decides
 * what each person sees and may change.
 */
import { supabase } from './supabase.js';
import { planSave, planUndo } from '../../supabase/functions/_shared/practice.js';

const me = async () => (await supabase.auth.getUser()).data.user.id;
const friendly = (error, fallback) =>
  new Error(/row-level security|violates/.test(error.message) ? fallback : error.message);

export async function listStrategy(orgId) {
  const [themes, initiatives, outcomes] = await Promise.all([
    supabase.from('themes').select('*').eq('org_id', orgId).order('position').order('created_at'),
    supabase.from('initiatives').select('*').eq('org_id', orgId).order('year', { ascending: false }).order('created_at'),
    supabase.from('outcomes').select('*').eq('org_id', orgId).order('position')
  ]);
  for (const r of [themes, initiatives, outcomes]) if (r.error) throw r.error;
  return { themes: themes.data, initiatives: initiatives.data, outcomes: outcomes.data };
}

const STRATEGY = new Set(['themes', 'initiatives', 'outcomes']);

export async function saveStrategy(table, row) {
  if (!STRATEGY.has(table)) throw new Error('Unknown strategy table');
  const { id, ...fields } = row;
  const q = id ? supabase.from(table).update(fields).eq('id', id) : supabase.from(table).insert(fields);
  const { data, error } = await q.select().single();
  if (error) throw friendly(error, 'Only leaders, champions, and admins can change strategy.');
  return data;
}

export async function deleteStrategy(table, id) {
  if (!STRATEGY.has(table)) throw new Error('Unknown strategy table');
  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) throw friendly(error, 'Only leaders, champions, and admins can change strategy.');
}

/** Every item you can see in the org; the database decides which. */
export async function listItems(orgId) {
  const { data, error } = await supabase.from('items').select('*').eq('org_id', orgId)
    .order('due_on', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

const ITEM_FIELDS = ['kind', 'level', 'team_id', 'title', 'body', 'owner_id', 'requested_by', 'theme_id', 'initiative_id',
  'parent_id', 'issue_type', 'period_kind', 'quarter_start', 'measure_id', 'target', 'done_means', 'state', 'track',
  'outcome_reason', 'due_on', 'priority', 'version_id', 'archived', 'behavior_ids', 'source_iteration_id', 'source', 'is_draft', 'check_on', 'value_ids', 'decision_right'];

export async function saveItem(orgId, item) {
  const fields = {};
  for (const k of ITEM_FIELDS) if (k in item) fields[k] = item[k] === '' ? null : item[k];
  const q = item.id
    ? supabase.from('items').update(fields).eq('id', item.id)
    : supabase.from('items').insert({ ...fields, org_id: orgId, created_by: await me() });
  const { data, error } = await q.select().single();
  if (error) throw friendly(error, "You can't change that item.");
  // Finished: the portal offers to thank whoever was in it (NextStepHost).
  if (item.id && ['done', 'solved'].includes(fields.state)) window.dispatchEvent(new CustomEvent('cp-next', { detail: { item: data } }));
  return data;
}

/**
 * One change to an issue's five steps (R11.1): ask, answer, unask, root, skip,
 * step, howto or close. Two people writing at once both keep what they wrote.
 * Returns the issue as it now is.
 */
export async function issueWork(id, what, data = {}) {
  const { data: row, error } = await supabase.rpc('issue_work', { p_item: id, p_do: what, p_data: data });
  if (error) throw new Error(error.message);
  return row;
}

/** Who decides, alone: the other person in a one-to-one may set it too (R11.11.1). */
export async function setDecisionRight(id, right) {
  const { data, error } = await supabase.rpc('set_decision_right', { p_item: id, p_right: right || null });
  if (error) throw new Error(/row-level/.test(error.message) ? "You can't change that item." : error.message);
  return data;
}

export async function deleteItem(id) {
  const { error } = await supabase.from('items').delete().eq('id', id);
  if (error) throw friendly(error, 'Only its creator or an admin can delete it.');
}

/** Changes to any item you can see between two moments: what a session updated. */
/** What Miles did to these items (with Miles, or from an emailed reply), newest first: for the lines under a list. */
export async function listMilesEvents(itemIds) {
  if (!itemIds.length) return [];
  const { data, error } = await supabase.from('item_events').select('*').in('item_id', itemIds.slice(0, 300)).in('via', ['coach', 'email']).order('at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function listItemEventsBetween(orgId, from, to) {
  const { data, error } = await supabase.from('item_events').select('*').eq('org_id', orgId)
    .gte('at', from).lte('at', to).neq('kind', 'created').order('at');
  if (error) throw error;
  return data ?? [];
}

export async function getFollowThrough(orgId) {
  const { data, error } = await supabase.rpc('my_follow_through', { p_org: orgId });
  if (error) throw error;
  return data;
}

/* ------------------------------------------------ edits Miles proposes */

const BEHAVIOR_FIELDS = new Set(['title', 'description', 'hard_rule', 'failure_state', 'quick_tip']);
const RITUAL_FIELDS = new Set(['name', 'cadence', 'owner', 'description', 'practice']);

export async function updateBehaviorField(orgId, behaviorId, field, value, previous) {
  if (!BEHAVIOR_FIELDS.has(field)) throw new Error('That part of a behavior cannot be changed here.');
  const { data, error } = await supabase.from('behaviors').update({ [field]: value }).eq('id', behaviorId).select('id');
  if (error || !data?.length) throw new Error('Only a champion or admin can change a behavior.');
  await supabase.from('behavior_edits').insert({ org_id: orgId, behavior_id: behaviorId, field, from_val: previous, to_val: value, by: await me() });
}

/* How to practice it, from Miles' card (R11.8.5): several parts in one save, logged like any behavior edit. */
const PRACTICE_COLUMNS = 'quick_tip, hard_rule, failure_state, coaching_tips, teaching_points, questions';
const logged = (v) => (Array.isArray(v) ? v.join('\n') : v);

async function readPractice(behaviorId) {
  const { data, error } = await supabase.from('behaviors').select(PRACTICE_COLUMNS).eq('id', behaviorId).maybeSingle();
  if (error || !data) throw new Error('That behavior is no longer there.');
  return data;
}

async function writePractice(orgId, behaviorId, changes) {
  const { data, error } = await supabase.from('behaviors')
    .update(Object.fromEntries(changes.map((c) => [c.field, c.to]))).eq('id', behaviorId).select('id');
  if (error || !data?.length) throw new Error('Only a champion or admin can change a behavior.');
  const by = await me();
  await supabase.from('behavior_edits').insert(changes.map((c) => ({ org_id: orgId, behavior_id: behaviorId, field: c.field, from_val: logged(c.from), to_val: logged(c.to), by })));
}

/** Saves the chosen parts over the behavior as it is now. Returns { writes, conflicts }. */
export async function savePractice(orgId, behaviorId, parts) {
  const plan = planSave(parts, await readPractice(behaviorId));
  if (plan.writes.length) await writePractice(orgId, behaviorId, plan.writes.map((w) => ({ field: w.field, from: w.before, to: w.after })));
  return plan;
}

/** Puts back what a saved card changed. Returns the parts left alone because someone rewrote them. */
export async function undoPractice(orgId, behaviorId, writes) {
  const { updates, left } = planUndo(writes, await readPractice(behaviorId));
  if (updates.length) await writePractice(orgId, behaviorId, updates);
  return { updates, left };
}

export async function updateRitualField(ritualId, field, value) {
  if (!RITUAL_FIELDS.has(field)) throw new Error('That part of a ritual cannot be changed here.');
  const { data, error } = await supabase.from('rituals').update({ [field]: value }).eq('id', ritualId).select('id');
  if (error || !data?.length) throw new Error('Only a champion or admin can change a ritual.');
}

export async function setMilesActions(messageId, actions) {
  const { error } = await supabase.from('coach_messages').update({ actions }).eq('id', messageId);
  if (error) throw error;
}

/** A confirmed Miles change to an item: runs as you, and history says it came by Miles. */
export async function coachUpdateItem(id, changes) {
  const { data, error } = await supabase.rpc('coach_update_item', { p_id: id, p_changes: changes });
  if (error) throw new Error(/can't change|row-level/.test(error.message) ? "You can't change that item." : error.message);
  return data;
}

/* ---------------------------------------------- periods, bands, weekly values (R8.2) */

/** Everything the Measures and Rocks screens need, in one round trip. */
export async function listPeriodData(orgId) {
  await supabase.rpc('ensure_versions', { p_org: orgId });
  const [goals, values, weeks, versions] = await Promise.all([
    supabase.from('measure_goals').select('*').eq('org_id', orgId),
    supabase.from('measure_values').select('id, measure_id, week_ending, value, note, entered_at').eq('org_id', orgId).order('week_ending', { ascending: false }),
    supabase.from('item_weeks').select('item_id, week_ending, code').eq('org_id', orgId),
    supabase.from('period_versions').select('*').eq('org_id', orgId).order('starts_on')
  ]);
  for (const r of [goals, values, weeks, versions]) if (r.error) throw r.error;
  return { goals: goals.data, values: values.data, weeks: weeks.data, versions: versions.data };
}

const locked = (error, fallback) => friendly(error, fallback);

export async function saveMeasureGoal(orgId, measureId, versionId, bands) {
  const row = { org_id: orgId, measure_id: measureId, version_id: versionId, updated_at: new Date().toISOString(), ...bands };
  const { error } = await supabase.from('measure_goals').upsert(row, { onConflict: 'measure_id,version_id' });
  if (error) throw locked(error, 'Only leaders, champions, and admins set bands, and only in a version that is still open.');
}

/** The final typed for a measure before its period closes (R12.0). Null takes it off. */
export async function setDraftFinal(versionId, measureId, value) {
  const { error } = await supabase.rpc('set_draft_final', { p_version: versionId, p_measure: measureId, p_value: value });
  if (error) throw new Error(error.message);
}

/** One week's number for one measure, or null. */
export async function getMeasureValue(measureId, weekEnding) {
  const { data, error } = await supabase.from('measure_values').select('value').eq('measure_id', measureId).eq('week_ending', weekEnding).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value === null || data?.value === undefined ? null : Number(data.value);
}

export async function saveMeasureValue(orgId, measureId, weekEnding, value) {
  const q = value === null || value === ''
    ? supabase.from('measure_values').delete().eq('measure_id', measureId).eq('week_ending', weekEnding)
    : supabase.from('measure_values').upsert({ org_id: orgId, measure_id: measureId, week_ending: weekEnding, value: Number(value), entered_at: new Date().toISOString() },
      { onConflict: 'measure_id,week_ending' });
  const { error } = await q;
  if (error) throw locked(error, "Only the measure's owner or a leader can enter values, and only in a quarter that is still open.");
}

export async function setItemWeek(orgId, itemId, weekEnding, code) {
  const q = code
    ? supabase.from('item_weeks').upsert({ org_id: orgId, item_id: itemId, week_ending: weekEnding, code, set_at: new Date().toISOString() },
      { onConflict: 'item_id,week_ending' })
    : supabase.from('item_weeks').delete().eq('item_id', itemId).eq('week_ending', weekEnding);
  const { error } = await q;
  if (error) throw locked(error, "Only the rock's owner, its creator, or an admin can code it, and only in an open quarter.");
}

const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};

/** Put one rock into another: the first is kept, the second archived. */
export const combineRocks = (keepId, otherId, { title, ownerId, doneMeans }) =>
  rpc('combine_rocks', { p_keep: keepId, p_other: otherId, p_title: title, p_owner: ownerId, p_done_means: doneMeans });

/** Close the current version on a date; the ahead one (or a new one) goes live. */
export const closeVersion = (versionId, closeDate, fiscalStart, name, final, decisions) =>
  rpc('close_version', { p_version: versionId, p_close: closeDate, p_fiscal: fiscalStart, p_name: name ?? '', p_final: final ?? {}, p_decisions: decisions ?? {} });

/** A closed version's final values and statuses, and its name, can be revised. */
export const reviseVersion = (versionId, final, name) => rpc('revise_version', { p_version: versionId, p_final: final, p_name: name ?? '' });
export const renameVersion = (versionId, name) => rpc('rename_version', { p_version: versionId, p_name: name ?? '' });
export const planAhead = (orgId, scope, kind) => rpc('plan_ahead', { p_org: orgId, p_scope: scope, p_kind: kind });
export const setVersionArchived = (versionId, archived) => rpc('set_version_archived', { p_version: versionId, p_archived: archived });
