import { invitedBy } from './invited.js';
import { getSource } from './campaign.js';
import { createClient } from '@supabase/supabase-js';
import { accessState } from './billing.js';
import { BUNDLE, priceAt } from '../../supabase/functions/_shared/bundles.js';
import { forgetDismissed } from './dismissStore.js';
import { todayISO } from './dates.js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * Did this page load come from a password reset email? Worked out here, before
 * the client below is created, because the client removes the reset tokens
 * from the address bar as soon as it has read them.
 */
export const ARRIVED_FROM_RESET = typeof window !== 'undefined' &&
  /type=recovery|[?&]reset=1/.test(window.location.search + window.location.hash);

/** Null when the app is running in local mode; api.js routes around it. */
export const supabase = URL && KEY
  ? createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

/* ------------------------------------------------------------------ session */

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/**
 * The signed-in user, read from the session kept in this browser. Unlike
 * auth.getUser(), it makes no network call. The server still checks the token
 * on every request, so nothing here decides who may do what.
 */
async function localUser() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

export function onAuthChange(cb) {
  return supabase.auth.onAuthStateChange((event, session) => cb(session, event));
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email).trim().toLowerCase(),
    password
  });
  // Supabase already returns one message for a wrong password and an unknown
  // address, which is what we want a sign-in form to say.
  if (error) throw new Error('That email and password do not match an account.');
  forgetDismissed();
  return data.user;
}

/**
 * Supabase would change the password on the session alone, so someone at an
 * unlocked screen could take the account. Signing in again with the current
 * password proves it first, goes through Supabase's own rate limit, and gives
 * a fresh session, which "Secure password change" in the project settings wants.
 */
export async function changeOwnPassword(current, next) {
  if (!next || next.length < 8) throw new Error('Use at least eight characters.');
  const { data: { session } } = await supabase.auth.getSession();
  const email = session?.user?.email;
  if (!email) throw new Error('Not signed in.');

  const { error: wrong } = await supabase.auth.signInWithPassword({ email, password: current ?? '' });
  if (wrong) throw new Error('Current password is wrong.');

  const { error } = await supabase.auth.updateUser({ password: next });
  if (!error) return;
  if (error.code === 'same_password') throw new Error('Choose a password different from the current one.');
  if (error.code === 'weak_password') throw new Error(`That password is too weak. ${error.message}`);
  throw error;
}

export async function signOut() {
  forgetDismissed();
  await supabase.auth.signOut();
}

/* ------------------------------------------------------- organizations, roles */

/**
 * A person belongs to exactly one organization (memberships has a unique
 * constraint on user_id), so this normally returns a single row. The super
 * user is the exception and sees every organization.
 */
export async function listMyOrganizations() {
  // Asked together: nearly everyone needs both answers, and the page waits on them.
  const { data: { session } } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  const [{ data: isSuper }, own] = await Promise.all([
    supabase.rpc('is_platform_admin'),
    // Everyone can read every membership in their organization (Admin lists the
    // people), so this must ask for the signed-in person's own row by id.
    // Without the filter it returned whichever member came back first, with
    // that person's name and role.
    userId ? supabase.from('memberships').select('role, display_name, organizations(*)').eq('user_id', userId).limit(1) : { data: [] }
  ]);

  if (isSuper) {
    const { data, error } = await supabase.from('organizations').select('*').order('name');
    if (error) throw error;
    return data.map((o) => ({ ...o, role: 'owner', displayName: 'Super Admin', isSuper: true }));
  }

  if (!userId) return [];
  const { data, error } = own;
  if (error) throw error;
  if (!data.length) {
    // A member of an organization whose plan has lapsed reads nothing, by
    // design. Say why instead of "not attached to an organization".
    const { data: paused } = await supabase.rpc('my_paused_org');
    if (paused?.inactive) {
      throw new Error(`Your account is inactive because ${paused.org_name}'s plan covers fewer people. Ask your culture champion${paused.champion ? `, ${paused.champion}` : ''}.`);
    }
    if (paused?.org_name) {
      throw new Error(`${paused.org_name}'s culture portal is paused, so only its culture champion` +
        `${paused.champion ? `, ${paused.champion},` : ''} can sign in right now. Nothing has been deleted; ask them to bring the plan up to date.`);
    }
  }
  return data.map((m) => ({ ...m.organizations, role: m.role, displayName: m.display_name, isSuper: false }));
}

export async function updateOrganization(orgId, fields) {
  const { data, error } = await supabase
    .from('organizations').update(fields).eq('id', orgId).select().single();
  if (error) throw error;
  return data;
}

export async function setWeeklyBehavior(orgId, behaviorId) {
  const { error } = await supabase
    .from('organizations').update({ weekly_behavior_id: behaviorId }).eq('id', orgId);
  if (error) throw error;
}



/* ----------------------------------------------------------------- values */

export async function createValue(orgId, { name, description, position = 99 }) {
  // R7: values carry no C.
  const { data, error } = await supabase
    .from('values_').insert({ org_id: orgId, name, description, position }).select().single();
  if (error) throw error;
  return data;
}

export async function updateValue(valueId, fields) {
  const { keepDraft, ...rest } = fields;
  const { data, error } = await supabase
    .from('values_').update(rest).eq('id', valueId).select().single();
  if (error) throw error;
  if (keepDraft) await keepAsDraft('values_', valueId);
  return data;
}

/** Changing the wording clears a Draft tag (a database trigger); "Keep as draft" puts it back. */
async function keepAsDraft(table, id) {
  const { error } = await supabase.from(table).update({ is_example: true }).eq('id', id);
  if (error) throw error;
}

/** Every remaining Draft tag in the organization, in one step. */
export async function finishDrafts(orgId) {
  const { data, error } = await supabase.rpc('finish_drafts', { p_org: orgId });
  if (error) throw new Error(error.message);
  return data;
}

/** One notice and one email each, asking everyone for practice ideas. */
export async function inviteIdeas(orgId) {
  const { data, error } = await supabase.rpc('invite_ideas', { p_org: orgId });
  if (error) throw new Error(error.message);
  return data;
}

/** An admin puts an idea on the behavior's list, in their words. */
export async function addIdea(commentId, text) {
  const { error } = await supabase.rpc('add_idea', { p_comment: commentId, p_text: text });
  if (error) throw new Error(error.message);
}

/** A behavior's newest practice ideas, for the home card. */
export async function behaviorIdeas(behaviorId) {
  const { data, error } = await supabase.from('record_comments').select('id, user_id, part, body').eq('kind', 'behavior').eq('record_id', behaviorId).not('part', 'is', null).order('created_at', { ascending: false }).limit(10);
  if (error) throw error;
  return data ?? [];
}

/** One behavior or value is no longer a draft. */
export async function makeFinal(kind, id) {
  const { error } = await supabase.rpc('make_final', { p_kind: kind, p_id: id });
  if (error) throw new Error(error.message);
}

export async function deleteValue(valueId) {
  const { error } = await supabase.from('values_').delete().eq('id', valueId);
  if (error) throw error;
}

/* -------------------------------------------------------------- behaviors */

export async function createBehavior(orgId, fields) {
  // R7: Cs live in behavior_categories; behaviors.category is no longer written.
  const { valueIds = [], categories = [], category: _old, ...rest } = fields;
  if (!rest.number) {
    // The next free one, past drafts and archived ones, which keep theirs.
    const { data: last } = await supabase.from('behaviors').select('number').eq('org_id', orgId).order('number', { ascending: false }).limit(1);
    rest.number = (last?.[0]?.number ?? 0) + 1;
  }
  const { data, error } = await supabase
    .from('behaviors').insert({ org_id: orgId, ...rest }).select().single();
  if (error) throw error;
  if (valueIds.length) await setBehaviorValues(data.id, valueIds);
  if (categories.length) await setBehaviorCategories(data.id, categories);
  return data;
}

/** Archived behaviors, newest number first, for Name's Archived list (R10.10). */
export async function listArchivedBehaviors(orgId) {
  const { data, error } = await supabase.from('behaviors').select('id, number, title, description').eq('org_id', orgId).eq('archived', true).order('number');
  if (error) throw error;
  return data ?? [];
}

export async function updateBehavior(behaviorId, fields) {
  const { valueIds, categories, category: _old, keepDraft, ...rest } = fields;
  const { data, error } = await supabase
    .from('behaviors').update(rest).eq('id', behaviorId).select().single();
  if (error) throw error;
  if (keepDraft) await keepAsDraft('behaviors', behaviorId);
  if (valueIds) await setBehaviorValues(behaviorId, valueIds);
  if (categories) await setBehaviorCategories(behaviorId, categories);
  return data;
}

/** The 6Cs a behavior carries, replacing what it had. None is fine. */
async function setBehaviorCategories(behaviorId, categories) {
  const { error: delErr } = await supabase.from('behavior_categories').delete().eq('behavior_id', behaviorId);
  if (delErr) throw delErr;
  if (!categories.length) return;
  const { error } = await supabase.from('behavior_categories')
    .insert([...new Set(categories)].map((category) => ({ behavior_id: behaviorId, category })));
  if (error) throw error;
}

export async function deleteBehavior(behaviorId) {
  const { error } = await supabase.from('behaviors').delete().eq('id', behaviorId);
  if (error) throw error;
}

/* ------------------------------------------------------------------ people */

export async function listMembers(orgId) {
  const { data, error } = await supabase
    .from('memberships')
    .select('id, role, display_name, user_id, email, team_id, avatar_path, inactive')
    .eq('org_id', orgId)
    .order('role');
  if (error) throw error;
  return data.map((m) => ({ ...m, avatar_url: avatarUrl(m.avatar_path) }));
}

/* -------------------------------------------------- administration of users */

/**
 * Calls an edge function and, when it fails, surfaces the function's own
 * explanation. On an error the library leaves `data` empty and puts the reply
 * in `error.context`; reading `data` alone only ever yields "Edge Function
 * returned a non-2xx status code", which says nothing useful.
 */
async function invokeFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;

  let message = error.message;
  const reply = error.context;
  if (reply && typeof reply.clone === 'function') {
    try {
      const parsed = await reply.clone().json();
      message = parsed?.error || parsed?.message || message;
      if (parsed?.detail) message += ` (${parsed.detail})`;
    } catch {
      try {
        const text = await reply.text();
        if (text) message = text;
      } catch { /* keep the library's message */ }
    }
    if (reply.status === 404) {
      message = `The ${name} function is not deployed. Run: supabase functions deploy ${name}`;
    }
  }
  throw new Error(message);
}

/**
 * Creating an account needs the admin API, which never belongs in a browser,
 * so these go through the manage-users edge function. It re-checks the
 * caller's role with their own token before doing anything.
 */
async function manageUsers(action, payload) {
  return invokeFunction('manage-users', { action, ...payload });
}

export const createUser = async (orgId, { email, name, role, sendWelcome = true, teamId = null }) => {
  const res = await manageUsers('create', { orgId, email, name, role, sendWelcome, teamId });
  syncPeople(orgId);
  return res;
};

/** Who was invited and hasn't confirmed their address. */
export async function unconfirmedMembers(orgId) {
  const { data, error } = await supabase.rpc('unconfirmed_members', { p_org: orgId });
  if (error) throw error;
  return data ?? [];
}

/** Sends, or re-sends, the welcome note to someone already in the organization. */
export const sendWelcomeEmail = (userId) => manageUsers('send-welcome', { userId });

export const updateUserRole = (userId, role) => manageUsers('set-role', { userId, role });
export const removeUser = async (userId, orgId) => {
  const res = await manageUsers('remove', { userId });
  if (orgId) syncPeople(orgId);
  return res;
};
export const resetUserPassword = (userId, password) => manageUsers('reset-password', { userId, password });

export async function createOrganization(fields) {
  const { data, error } = await supabase.from('organizations').insert(fields).select().single();
  if (error) throw error;
  return data;
}

export async function listAllOrganizations() {
  const { data, error } = await supabase.from('organizations').select('*').order('name');
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------------ content */

export async function listCategories() {
  const { data, error } = await supabase.from('categories').select('*').order('position');
  if (error) throw error;
  return data;
}

export async function listValues(orgId) {
  const { data, error } = await supabase
    .from('values_')
    .select('*')
    .eq('org_id', orgId)
    .order('position');
  if (error) throw error;
  return data;
}

export async function listSystemCategories(orgId) {
  const { data, error } = await supabase
    .from('system_categories')
    .select('*')
    .eq('org_id', orgId)
    .order('position');
  if (error) throw error;
  return data;
}

export async function createSystemCategory(orgId, name, position = 99) {
  const { data, error } = await supabase
    .from('system_categories')
    .insert({ org_id: orgId, name, position })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** R9: a system with a description, made by an admin, champion or leader. */
export async function saveSystem(orgId, sys) {
  const fields = { name: sys.name, description: sys.description ?? null, ...('rules' in sys ? { rules: sys.rules || null } : {}), ...('owner_id' in sys ? { owner_id: sys.owner_id || null } : {}) };
  const q = sys.id ? supabase.from('system_categories').update(fields).eq('id', sys.id)
    : supabase.from('system_categories').insert({ org_id: orgId, position: 99, ...fields });
  const { data, error } = await q.select().single();
  if (error) throw error;
  return data;
}

/**
 * R9: a system's whole agenda, replacing what it had. Each slot is a ritual
 * in a section (before, meeting, after), in order, with a delay in minutes
 * for before and after (negative is before the session).
 */
export async function setSystemAgenda(systemId, slots) {
  const { data: have, error: readErr } = await supabase.from('ritual_systems').select('id, ritual_id, part, position, delay_minutes, minutes, settings').eq('system_category_id', systemId);
  if (readErr) throw readErr;
  // Slots are changed in place: their own wording stays, and the history says only what changed.
  const rows = slots.map((x, i) => ({
    id: have.some((h) => h.id === x.id) ? x.id : null,
    fields: {
      system_category_id: systemId, ritual_id: x.ritual_id, part: x.part ?? 'meeting',
      position: x.position ?? i, delay_minutes: x.part === 'meeting' ? null : (x.delay_minutes ?? null),
      minutes: x.minutes ?? null, ...(x.settings ? { settings: x.settings } : {})
    }
  }));
  const gone = have.filter((h) => !rows.some((r) => r.id === h.id)).map((h) => h.id);
  if (gone.length) {
    const { error } = await supabase.from('ritual_systems').delete().in('id', gone);
    if (error) throw error;
  }
  for (const r of rows.filter((x) => x.id)) {
    const was = have.find((h) => h.id === r.id);
    if (Object.entries(r.fields).every(([k, v]) => k === 'system_category_id' || JSON.stringify(was[k]) === JSON.stringify(v))) continue;
    const { error } = await supabase.from('ritual_systems').update(r.fields).eq('id', r.id);
    if (error) throw error;
  }
  const fresh = rows.filter((x) => !x.id).map((x) => ({ settings: {}, ...x.fields }));
  if (!fresh.length) return;
  const { error } = await supabase.from('ritual_systems').insert(fresh);
  if (error) throw error;
}

/** Miles's agenda cards: rows of a system's agenda, each with its new minutes or position. */
export async function setAgendaSlots(rows) {
  for (const x of rows) {
    const { error } = await supabase.from('ritual_systems').update(x.fields).eq('id', x.id);
    if (error) throw error;
  }
}

/** R9: a seeded system (and its rituals) added to the org, or brought back. */
export async function seedSystem(orgId, key) {
  const { data, error } = await supabase.rpc('seed_system', { o: orgId, k: key });
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------------ packages */
const rpc = async (name, args) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
};
export const getRollout = (orgId) => rpc('rollout_status', { o: orgId });
/** What is off here and why (R11.23). Null until the database has it. */
export async function getOffState(orgId) {
  const { data, error } = await supabase.rpc('off_state', { o: orgId });
  return error ? null : data;
}
/** One item in the champion's Inbox. Returns when it was asked. */
export const askFeature = (orgId, feature) => rpc('ask_feature', { o: orgId, p_feature: feature });
export const trialState = (orgId) => rpc('trial_state', { o: orgId });
export const trialTips = (orgId) => rpc('trial_tips', { o: orgId });
export const cultureProgram = (orgId) => rpc('culture_program', { o: orgId });
export const startCultureRound = (orgId) => rpc('start_culture_round', { o: orgId });
export const previewRollout = (orgId, { stage = null, addons = null }) => rpc('rollout_preview', { o: orgId, p_stage: stage, p_addons: addons });
export const setRollout = (orgId, { stage = null, addons = null, pace = null }) => rpc('set_rollout', { o: orgId, p_stage: stage, p_addons: addons, p_pace: pace });
export const snoozeRollout = (orgId) => rpc('snooze_rollout', { o: orgId });
export const setPackagesOffered = (orgId, keys) => rpc('set_packages_offered', { o: orgId, keys });
export async function listPackages() {
  const { data, error } = await supabase.from('packages').select('key, name, systems');
  if (error) throw new Error(error.message);
  return data;
}

/** R9: archive a system, or bring it back; returns how many rituals went with it. */
export async function archiveSystem(systemId, on) {
  const { data, error } = await supabase.rpc('archive_system', { sys: systemId, on_off: on });
  if (error) throw error;
  return data;
}

/** R9: delete a system that was never run; returns how many seeded rituals went with it. */
export async function deleteSystem(systemId) {
  const { data, error } = await supabase.rpc('delete_system', { sys: systemId });
  if (error) throw error;
  return data;
}

/** R9: the filters an org made for itself. */
export async function listRitualFilters(orgId) {
  const { data, error } = await supabase.from('ritual_filters').select('*').eq('org_id', orgId).order('name');
  if (error) throw error;
  return data;
}

export async function saveRitualFilter(orgId, f) {
  const fields = { name: f.name, purpose: f.purpose ?? null, base: f.base, settings: f.settings ?? {},
    practice_shows: f.practice_shows ?? 'collapsed', archived: !!f.archived };
  const q = f.id ? supabase.from('ritual_filters').update(fields).eq('id', f.id)
    : supabase.from('ritual_filters').insert({ org_id: orgId, ...fields });
  const { data, error } = await q.select().single();
  if (error) throw error;
  return data;
}

export async function deleteRitualFilter(id) {
  const { error } = await supabase.from('ritual_filters').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ rhythms */

/** R9: the org's rhythms that you can see, with their attendees and ritual leads. */
export async function listRhythms(orgId) {
  const { data, error } = await supabase.from('rhythms')
    .select('*, rhythm_people ( user_id, position ), rhythm_rituals ( ritual_id, part, lead_user_id, delay_minutes )')
    .eq('org_id', orgId).order('name');
  if (error) throw error;
  return data.map((r) => ({ ...r, people: r.rhythm_people ?? [], leads: r.rhythm_rituals ?? [] }));
}

/** A rhythm with its attendees (in scribe order) and, per ritual, who leads and when. */
export async function saveRhythm(orgId, r, people, leads) {
  const fields = {
    system_category_id: r.system_category_id, name: r.name, repeats: r.repeats, on_day: r.on_day ?? null, on_week: r.on_week ?? null,
    starts_on: r.starts_on, starts_at: r.starts_at || null, ends_at: r.ends_at || null,
    facilitator_id: r.facilitator_id || null, scribe: r.scribe, scribe_id: r.scribe_id || null,
    ...(r.owner_id !== undefined ? { owner_id: r.owner_id || null } : {}),
    visibility: r.visibility, audience: r.audience ?? 'people', team_id: r.team_id || null,
    ...(r.calendar_uid !== undefined ? { calendar_uid: r.calendar_uid || null } : {})
  };
  const q = r.id ? supabase.from('rhythms').update(fields).eq('id', r.id)
    : supabase.from('rhythms').insert({ org_id: orgId, ...fields });
  const { data, error } = await q.select().single();
  if (error) throw error;
  const id = data.id;
  const { error: e1 } = await supabase.from('rhythm_people').delete().eq('rhythm_id', id);
  if (e1) throw e1;
  if (people.length) {
    const { error: e2 } = await supabase.from('rhythm_people').insert(people.map((u, i) => ({ rhythm_id: id, user_id: u, position: i })));
    if (e2) throw e2;
  }
  const { error: e3 } = await supabase.from('rhythm_rituals').delete().eq('rhythm_id', id);
  if (e3) throw e3;
  const rows = leads.filter((x) => x.lead_user_id || x.delay_minutes != null);
  if (rows.length) {
    const { error: e4 } = await supabase.from('rhythm_rituals').insert(rows.map((x) => ({ rhythm_id: id, ...x })));
    if (e4) throw e4;
  }
  return data;
}

export async function updateRhythm(id, fields) {
  const { error } = await supabase.from('rhythms').update(fields).eq('id', id);
  if (error) throw error;
}

export async function deleteRhythm(id) {
  const { error } = await supabase.from('rhythms').delete().eq('id', id);
  if (error) throw error;
}

/** Who was invited to a session and whether they were in the room. */
export async function setSessionPeople(iterationId, rows) {
  const { error: e1 } = await supabase.from('session_people').delete().eq('iteration_id', iterationId);
  if (e1) throw e1;
  if (!rows.length) return;
  const { error } = await supabase.from('session_people').insert(rows.map((x) => ({ iteration_id: iterationId, user_id: x.user_id, status: x.status })));
  if (error) throw error;
}

export async function listSessionPeople(iterationId) {
  const { data, error } = await supabase.from('session_people').select('user_id, status').eq('iteration_id', iterationId);
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------------ live mode */

/** Start a live session: everyone opens it, the facilitator moves the agenda. */
export async function startLive(orgId, { systemId = null, ritualId = null, rhythmId = null, scheduledFor = null, teamId = null, blocks, behaviorIds = [], here = false, parentId = null, startedAt = null, about = null }) {
  const user = await localUser();
  const now = new Date().toISOString();
  const began = startedAt ?? now;
  const { data, error } = await supabase.from('iterations').insert({
    org_id: orgId, system_category_id: systemId, ritual_id: ritualId, rhythm_id: rhythmId, scheduled_for: scheduledFor,
    team_id: teamId, held_at: began, started_at: began, block_started_at: now, status: 'live', is_draft: false,
    recorded_by: user.id, recorded_by_name: user.user_metadata?.display_name ?? user.email,
    run_by: user.id, run_by_name: user.user_metadata?.display_name ?? user.email, live_blocks: blocks, current_block: blocks[0]?.ritual_id ?? null, behavior_ids: behaviorIds,
    // Run It Here: the same screen, seen only by whoever runs it and whoever they invite.
    ...(here ? { live_here: true } : {}), ...(parentId ? { parent_id: parentId } : {}),
    // "Brainstorm this": the record the board starts from and can send back to.
    ...(about ? { brainstorm_kind: about.kind, brainstorm_id: about.id } : {})
  }).select().single();
  if (error) throw new Error(error.message);
  await joinLive(data.id, false);
  return data;
}

export async function getLiveSession(id) {
  const { data, error } = await supabase.from('iterations').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * An async run: a session people answer on their own time until `until`. It
 * opens at once for whoever it's for; the starter can email it to them.
 */
export async function startAsync(orgId, { systemId = null, ritualId = null, rhythmId = null, scheduledFor = null, teamId = null, blocks, behaviorIds = [], until, note = null, invited = null }) {
  const user = await localUser();
  const now = new Date().toISOString();
  const name = user.user_metadata?.display_name ?? user.email;
  const { data, error } = await supabase.from('iterations').insert({
    org_id: orgId, system_category_id: systemId, ritual_id: ritualId, rhythm_id: rhythmId, scheduled_for: scheduledFor,
    team_id: teamId, held_at: now, started_at: now, status: 'open', is_draft: false, async_until: until, async_note: note || null,
    async_invited: invited, recorded_by: user.id, recorded_by_name: name, run_by: user.id, run_by_name: name,
    live_blocks: blocks, current_block: null, behavior_ids: behaviorIds
  }).select().single();
  if (error) throw new Error(error.message);
  return data;
}

/** Every answer in a session, and yours to save while it's open. */
export async function listAnswers(iterationId) {
  const { data, error } = await supabase.from('session_answers').select('ritual_id, user_id, answer, answered_at, via').eq('iteration_id', iterationId).order('answered_at');
  if (error) throw error;
  return data;
}

export async function saveAnswer(iterationId, ritualId, answer) {
  const user = await localUser();
  const q = answer.trim()
    ? supabase.from('session_answers').upsert({ iteration_id: iterationId, ritual_id: ritualId, user_id: user.id, answer: answer.trim(), answered_at: new Date().toISOString(), via: null }, { onConflict: 'iteration_id,ritual_id,user_id' })
    : supabase.from('session_answers').delete().eq('iteration_id', iterationId).eq('ritual_id', ritualId).eq('user_id', user.id);
  const { error } = await q;
  if (error) throw error;
}

/**
 * Decide Async (R10.2): an async run about one item, for the people asked and
 * its owner, who leads it and, for an issue, decides. Anyone can start one.
 */
const ABOUT_COLUMN = { measure: 'about_measure_id', theme: 'about_theme_id', behavior: 'about_behavior_id', ritual: 'about_ritual_id', system: 'about_system_id', rhythm: 'about_rhythm_id', value: 'about_value_id' };
// quiet: no reminder email, for all but the first of several asked at once.
export async function startDecideAsync(orgId, { item, invited, until, note = null, quiet = false }) {
  const { data: rid, error: e1 } = await supabase.rpc('decide_async_ritual', { p_org: orgId });
  if (e1) throw new Error(e1.message);
  const user = await localUser();
  const now = new Date().toISOString();
  const name = user.user_metadata?.display_name ?? user.email;
  const asked = [...new Set(invited.filter((u) => u && u !== item.owner_id))];
  const { data, error } = await supabase.from('iterations').insert({
    org_id: orgId, ritual_id: rid, [ABOUT_COLUMN[item.kind] ?? 'about_item_id']: item.id, held_at: now, started_at: now, status: 'open', is_draft: false,
    async_until: until, async_note: note || null, async_invited: asked.length, live_invites: asked,
    recorded_by: user.id, recorded_by_name: name, run_by: item.owner_id ?? user.id, run_by_name: null,
    live_blocks: [{ ritual_id: rid, min: null, ...(ABOUT_COLUMN[item.kind] ? {} : { item_id: item.id }) }], current_block: null, behavior_ids: [],
    ...(quiet ? { async_reminded_at: now } : {})
  }).select().single();
  if (error?.code === '23505') throw new Error('One is already open on this. Only one runs at a time: open it from the notice at the top.');
  if (error) throw new Error(error.message);
  return data;
}

/** Miles's prompts for what an item's write-up is missing, and who to ask. */
/** Miles reads a sentence ("Ops, every Tuesday 9:00–10:25…") into a rhythm form's fields. */
export const parseRhythm = (orgId, text) => invokeFunction('rhythm-emails', { parseRhythm: text, orgId });
export const decidePrompts = (itemId, part = null, kind = null) => invokeFunction('rhythm-emails', { decidePrompts: itemId, ...(part ? { part } : {}), ...(ABOUT_COLUMN[kind] ? { decideKind: kind } : {}) });
/** Miles's summary of the comments on a Decide Async run. */
export const decideSummary = (iterationId) => invokeFunction('rhythm-emails', { decideSummary: iterationId });
/** After Decide: the decision and its action items, to everyone asked. */
export const sendDecided = (iterationId, comment = null) => invokeFunction('rhythm-emails', { decided: iterationId, ...(comment?.trim() ? { comment: comment.trim() } : {}) });
/** Keep it open: a new deadline, the same people. */
export async function reopenDecide(iterationId, until) {
  const { error } = await supabase.rpc('decide_async_reopen', { p_iteration: iterationId, p_until: until });
  if (error) throw new Error(error.message);
}

/** Ask more people, or move the date, on an item's open round. */
export async function roundEdit(iterationId, { add = [], until = null } = {}) {
  const { error } = await supabase.rpc('round_edit', { p_iteration: iterationId, p_add: add, p_until: until });
  if (error) throw new Error(error.message);
}

export async function closeAsync(id) {
  const { error } = await supabase.rpc('close_async', { p_iteration: id });
  if (error) throw error;
}

/** The facilitator's invitations to a live session: who else sees it is live. */
export async function liveInvite(id, userIds) {
  const { error } = await supabase.rpc('live_invite', { p_iteration: id, p_users: userIds });
  if (error) throw error;
}

/** The facilitator moves to a block, changes the blocks, or ends the session. */
export async function liveSet(id, current, blocks = null, end = false) {
  const { error } = await supabase.rpc('live_set', { p_iteration: id, p_current: current, p_blocks: blocks, p_end: end });
  if (error) throw new Error(error.message);
}

/* R11.1: what a session keeps while it runs. The database says who may. */
const sessionCall = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};
/** Puts an issue on the session's list for today, or takes it off. Returns the list, in order. */
export const sessionPick = (id, itemId, on = true) => sessionCall('session_pick', { p_iteration: id, p_item: itemId, p_on: on });
/** The one issue being worked and its step, on every screen; null puts it away. */
export const sessionFocus = (id, itemId, step = null) => sessionCall('session_focus', { p_iteration: id, p_item: itemId, p_step: step });
/** Who else hears about it when it ends: { people: [ids], note }. */
export const sessionTell = (id, tell) => sessionCall('session_tell', { p_iteration: id, p_tell: tell });

/** Highlights from a session, oldest first. */
export async function listHighlights(id) {
  const { data, error } = await supabase.from('session_highlights').select('*').eq('iteration_id', id).order('created_at');
  if (error) throw error;
  return data;
}
export async function addHighlight(orgId, id, tone, body) {
  const { data, error } = await supabase.from('session_highlights').insert({ org_id: orgId, iteration_id: id, tone, body: body.trim() }).select().single();
  if (error) throw new Error(/row-level|policy/i.test(error.message) ? "You can add a highlight while the session is running and you're in it." : error.message);
  return data;
}
export async function deleteHighlight(id) {
  const { error } = await supabase.from('session_highlights').delete().eq('id', id);
  if (error) throw error;
}
/** What a highlight became: a recognition, a story, an issue or an idea. */
export const highlightBecame = (id, kind, ref = null) => sessionCall('highlight_became', { p_id: id, p_kind: kind, p_ref: ref });

/** Joining marks you in the room (late, after the first minutes). */
export async function joinLive(id, late) {
  const user = await localUser();
  const { error } = await supabase.from('session_people')
    .upsert({ iteration_id: id, user_id: user.id, status: late ? 'late' : 'present' }, { onConflict: 'iteration_id,user_id', ignoreDuplicates: true });
  if (error) throw error;
}

export async function setRoomStatus(id, userId, status) {
  const { error } = await supabase.from('session_people').upsert({ iteration_id: id, user_id: userId, status }, { onConflict: 'iteration_id,user_id' });
  if (error) throw error;
}

/** What a block added points back to: its session, and the ritual it was on (R12). */
export async function linkItem(id, fields) {
  const { error } = await supabase.from('items').update(fields).eq('id', id);
  if (error) throw error;
}

export async function rateSession(id, rating, comment) {
  const user = await localUser();
  const { error } = await supabase.from('session_ratings')
    .upsert({ iteration_id: id, user_id: user.id, rating, comment: comment?.trim() || null, rated_at: new Date().toISOString() }, { onConflict: 'iteration_id,user_id' });
  if (error) throw error;
}

/** Your rating, and for the facilitator everyone's with comments. */
export async function listRatings(id) {
  const { data, error } = await supabase.from('session_ratings').select('user_id, rating, comment').eq('iteration_id', id);
  if (error) throw error;
  return data ?? [];
}

/** Everyone's numbers, once all in the room have rated or rating is closed. */
export async function listRatingsShown(id) {
  const { data, error } = await supabase.rpc('session_ratings_shown', { p_iteration: id });
  if (error) throw error;
  return data ?? [];
}

export async function closeRating(id) {
  const { error } = await supabase.rpc('close_rating', { p_iteration: id });
  if (error) throw new Error(error.message);
}

/**
 * Every change to a live session reaches this screen: the session itself,
 * who's in the room, ratings, and items and codes anywhere in the org.
 * Presence says who has it open right now. Returns a function to stop.
 */
export function subscribeLive(id, orgId, me, { onSession, onRoom, onItems, onPresence, onAnswers, onHighlights }) {
  const ch = supabase.channel(`live:${id}`, { config: { presence: { key: me } } })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'iterations', filter: `id=eq.${id}` }, (p) => onSession?.(p.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'session_people', filter: `iteration_id=eq.${id}` }, () => onRoom?.())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'session_ratings', filter: `iteration_id=eq.${id}` }, () => onRoom?.())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'session_answers', filter: `iteration_id=eq.${id}` }, () => onAnswers?.())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'session_highlights' }, () => onHighlights?.())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: `org_id=eq.${orgId}` }, () => onItems?.())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'item_weeks', filter: `org_id=eq.${orgId}` }, () => onItems?.())
    .on('presence', { event: 'sync' }, () => onPresence?.(Object.keys(ch.presenceState())))
    .subscribe((status) => { if (status === 'SUBSCRIBED') ch.track({ at: Date.now() }); });
  return () => { supabase.removeChannel(ch); };
}

/** New and ending live sessions in the org, so "Live now" shows without a reload. */
export function subscribeOrgLive(orgId, onChange, onNotice = null) {
  let ch = supabase.channel(`org-live:${orgId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'iterations', filter: `org_id=eq.${orgId}` }, (p) => onChange(p.new ?? p.old));
  // A notice posted to one of your teams, so the count on your name badge shows it.
  if (onNotice) {
    ch = ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'items', filter: `org_id=eq.${orgId}` },
      (p) => { if (p.new?.kind === 'notice') onNotice(p.new); });
  }
  ch.subscribe();
  return () => { supabase.removeChannel(ch); };
}

/** Attendance for a rhythm's grid: who was where in each of its sessions, and RSVPs. */
export async function listRhythmAttendance(rhythmId, iterationIds) {
  const [sp, rs] = await Promise.all([
    iterationIds.length ? supabase.from('session_people').select('iteration_id, user_id, status').in('iteration_id', iterationIds) : { data: [] },
    supabase.from('rhythm_rsvps').select('on_date, user_id, response').eq('rhythm_id', rhythmId)
  ]);
  if (sp.error) throw sp.error;
  if (rs.error) throw rs.error;
  return { people: sp.data ?? [], rsvps: rs.data ?? [] };
}

/** One person's mark on one session; null takes them off it (not invited). */
export async function setSessionPerson(iterationId, userId, status) {
  const q = status
    ? supabase.from('session_people').upsert({ iteration_id: iterationId, user_id: userId, status }, { onConflict: 'iteration_id,user_id' })
    : supabase.from('session_people').delete().eq('iteration_id', iterationId).eq('user_id', userId);
  const { error } = await q;
  if (error) throw error;
}

/** An RSVP for one date of a rhythm; null clears it. */
export async function setRsvp(rhythmId, onDate, userId, response) {
  const q = response
    ? supabase.from('rhythm_rsvps').upsert({ rhythm_id: rhythmId, on_date: onDate, user_id: userId, response }, { onConflict: 'rhythm_id,on_date,user_id' })
    : supabase.from('rhythm_rsvps').delete().eq('rhythm_id', rhythmId).eq('on_date', onDate).eq('user_id', userId);
  const { error } = await q;
  if (error) throw error;
}

/**
 * One round trip for everything the Name and behavior pages need:
 * behaviors with their values, 6Cs, placements and rituals.
 */
export async function listBehaviors(orgId) {
  // R4: the database moves the featured behavior on the organization's cadence.
  // Not awaited: it changes the organization's row, not the behaviors read below.
  Promise.resolve(supabase.rpc('maybe_advance_weekly', { p_org: orgId })).catch(() => { /* not migrated yet */ });
  // Links only: the value, system and ritual names come from the lists the
  // portal loads anyway (see shapeLibrary), so nothing is read twice.
  const { data, error } = await supabase
    .from('behaviors')
    .select(`
      *,
      behavior_values ( value_id ),
      behavior_categories ( category ),
      placements ( id, owner, cadence, artifact, template, system_category_id )
    `)
    .eq('org_id', orgId)
    .eq('archived', false)
    .order('number');
  if (error) throw error;
  return data;
}

async function setBehaviorValues(behaviorId, valueIds) {
  const { error: delErr } = await supabase
    .from('behavior_values')
    .delete()
    .eq('behavior_id', behaviorId);
  if (delErr) throw delErr;
  if (!valueIds.length) return;
  const { error } = await supabase
    .from('behavior_values')
    .insert(valueIds.map((value_id) => ({ behavior_id: behaviorId, value_id })));
  if (error) throw error;
}

/* --------------------------------------------------------------- placements */

export async function applySystem(orgId, behaviorId, { systemId, owner, cadence, artifact, template }) {
  const { data, error } = await supabase
    .from('placements')
    .insert({
      org_id: orgId,
      behavior_id: behaviorId,
      system_category_id: systemId,
      owner,
      cadence,
      artifact,
      template: template || null
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updatePlacement(placementId, fields) {
  const row = {};
  for (const k of ['owner', 'cadence', 'artifact', 'template']) if (fields[k] !== undefined) row[k] = fields[k];
  const { error } = await supabase.from('placements').update(row).eq('id', placementId);
  if (error) throw error;
}

export async function savePlacementTemplate(placementId, template) {
  const { error } = await supabase.from('placements').update({ template }).eq('id', placementId);
  if (error) throw error;
}

export async function removePlacement(placementId) {
  const { error } = await supabase.from('placements').delete().eq('id', placementId);
  if (error) throw error;
}

/* ------------------------------------------------------------------ rituals */

/**
 * Gives the behaviors and rituals their full shape from the lists loaded with
 * them: `values`, `placements[].system` and `rituals` on a behavior, and
 * `behaviors` on a ritual. The same shape the screens always had.
 */
export function shapeLibrary({ behaviors, values, systems, rituals }) {
  const valueBy = Object.fromEntries(values.map((v) => [v.id, { id: v.id, name: v.name }]));
  const systemBy = Object.fromEntries(systems.map((x) => [x.id, x]));
  const ritualsOf = new Map();
  const behaviorsOf = new Map();
  const behaviorBy = Object.fromEntries(behaviors.map((b) => [b.id, { id: b.id, number: b.number, title: b.title }]));
  for (const r of rituals) {
    for (const link of r.behavior_rituals ?? []) {
      ritualsOf.set(link.behavior_id, [...(ritualsOf.get(link.behavior_id) ?? []), r]);
      if (behaviorBy[link.behavior_id]) behaviorsOf.set(r.id, [...(behaviorsOf.get(r.id) ?? []), behaviorBy[link.behavior_id]]);
    }
  }
  return {
    behaviors: behaviors.map((b) => ({
      ...b,
      values: (b.behavior_values ?? []).map((v) => valueBy[v.value_id]).filter(Boolean),
      // R7: the 6Cs this behavior carries. Values carry none.
      categories: (b.behavior_categories ?? []).map((c) => c.category),
      placements: (b.placements ?? []).map((p) => ({
        id: p.id, owner: p.owner, cadence: p.cadence, artifact: p.artifact, template: p.template,
        systemId: systemBy[p.system_category_id]?.id, system: systemBy[p.system_category_id]?.name
      })),
      rituals: ritualsOf.get(b.id) ?? []
    })),
    rituals: rituals.map((r) => ({ ...r, behaviors: behaviorsOf.get(r.id) ?? [] }))
  };
}

export async function listRituals(orgId) {
  const { data, error } = await supabase
    .from('rituals')
    .select('*, behavior_rituals ( behavior_id ), ritual_systems ( id, system_category_id, part, position, delay_minutes, minutes, settings )')
    .eq('org_id', orgId)
    .order('created_at');
  if (error) throw error;
  return data.map((r) => ({
    ...r,
    // `behaviors` is filled in by shapeLibrary, from the behaviors list.
    behaviors: [],
    // The systems this ritual can be included in (R6).
    systemIds: [...new Set((r.ritual_systems ?? []).map((s) => s.system_category_id))],
    slots: r.ritual_systems ?? []
  }));
}

/** Which systems a ritual can be included in, replacing the list it had. */
export async function setRitualSystems(ritualId, systemIds) {
  const { error: delErr } = await supabase.from('ritual_systems').delete().eq('ritual_id', ritualId);
  if (delErr) throw delErr;
  if (!systemIds.length) return;
  const { error } = await supabase.from('ritual_systems')
    .insert(systemIds.map((system_category_id) => ({ ritual_id: ritualId, system_category_id })));
  if (error) throw error;
}

/**
 * The rituals included in a system session, made to match `wanted`
 * ([{ ritualId, behaviorIds }]): runs for newly ticked rituals are added under
 * the session, runs for unticked ones removed. The database gives them the
 * session's date, team and draft state.
 */
export async function setSessionRituals(orgId, sessionId, wanted) {
  const { data: have, error } = await supabase.from('iterations').select('id, ritual_id').eq('parent_id', sessionId);
  if (error) throw error;
  const keep = new Set(wanted.map((w) => w.ritualId));
  const gone = (have ?? []).filter((h) => !keep.has(h.ritual_id)).map((h) => h.id);
  if (gone.length) {
    const { error: delErr } = await supabase.from('iterations').delete().in('id', gone);
    if (delErr) throw delErr;
  }
  const present = new Set((have ?? []).map((h) => h.ritual_id));
  const add = wanted.filter((w) => !present.has(w.ritualId));
  if (!add.length) return;
  const user = await localUser();
  const { error: insErr } = await supabase.from('iterations').insert(add.map((w) => ({
    org_id: orgId, ritual_id: w.ritualId, parent_id: sessionId, behavior_ids: w.behaviorIds,
    run_seconds: w.runSeconds ?? null,
    recorded_by: user.id, recorded_by_name: user.user_metadata?.display_name ?? user.email,
    held_at: new Date().toISOString()   // replaced by the session's own date
  })));
  if (insErr) throw insErr;
}

export async function createRitual(orgId, ritual) {
  const { data, error } = await supabase
    .from('rituals')
    .insert({ org_id: orgId, ...ritual })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Editing an example ritual makes it yours, so clearing examples leaves it.
export async function saveRitualPractice(ritualId, practice) {
  const { error } = await supabase.from('rituals').update({ practice, is_example: false }).eq('id', ritualId);
  if (error) throw error;
}

export async function updateRitual(ritualId, fields) {
  const { data, error } = await supabase
    .from('rituals').update({ ...fields, is_example: false }).eq('id', ritualId).select().single();
  if (error) throw error;
  return data;
}

export async function deleteRitual(ritualId) {
  const { error } = await supabase.from('rituals').delete().eq('id', ritualId);
  if (error) throw error;
}

/** Applying a ritual carries its practice with it; nothing is copied. */
export async function applyRitual(behaviorId, ritualId) {
  const { error } = await supabase
    .from('behavior_rituals')
    .insert({ behavior_id: behaviorId, ritual_id: ritualId });
  if (error) throw error;
}

export async function unapplyRitual(behaviorId, ritualId) {
  const { error } = await supabase
    .from('behavior_rituals')
    .delete()
    .eq('behavior_id', behaviorId)
    .eq('ritual_id', ritualId);
  if (error) throw error;
}

/* -------------------------------------------------------------- iterations */

export async function recordIteration(orgId, { ritualId = null, systemId = null, teamId = null, behaviorIds = [], heldAt, notes, files = [], isDraft = false, runSeconds = null, runBy = null, runByName = null, parentId = null, rhythmId = null, scheduledFor = null, practiced = null }) {
  if (!!ritualId === !!systemId) throw new Error('A session runs one ritual or one system.');
  // A ritual with no behaviors (a seeded invite or RSVP) can be run with none.
  const user = await localUser();
  const { data: it, error } = await supabase.from('iterations').insert({
    org_id: orgId, ritual_id: ritualId, system_category_id: systemId, team_id: teamId,
    behavior_ids: behaviorIds,
    recorded_by: user.id, recorded_by_name: user.user_metadata?.display_name ?? user.email,
    held_at: heldAt ?? new Date().toISOString(), notes: notes ?? null, is_draft: !!isDraft,
    run_seconds: runSeconds, run_by: runBy, run_by_name: runByName, parent_id: parentId,
    rhythm_id: rhythmId, scheduled_for: scheduledFor,
    ...(practiced ? { practiced_org: !!practiced.org, practiced_team_ids: practiced.teams ?? [], practiced_user_ids: practiced.people ?? [] } : {})
  }).select().single();
  if (error) throw error;

  for (const file of files) {
    const path = `${orgId}/iterations/${it.id}/${Date.now()}-${file.name}`;
    const { error: upErr } = await supabase.storage
      .from('story-media').upload(path, file, { contentType: file.type });
    if (upErr) throw upErr;
    await supabase.from('iteration_attachments').insert({
      iteration_id: it.id, storage_path: path, file_name: file.name,
      mime_type: file.type, byte_size: file.size,
      kind: file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file'
    });
  }
  return it.id;
}

/**
 * behavior_ids is an array column, so Postgres cannot join it. The behaviors
 * are looked up in one extra query and attached, which the local backend has
 * always done; hosted mode was missing them.
 */
async function behaviorMap(rows, full = false, known = null) {
  const ids = [...new Set(rows.flatMap((r) => r.behavior_ids ?? []))];
  if (!ids.length) return {};
  // Behaviors the caller already has need no second trip.
  if (known && !full) {
    const have = Object.fromEntries(known.map((b) => [b.id, b]));
    if (ids.every((id) => have[id])) return have;
  }
  const { data, error } = await supabase
    .from('behaviors')
    .select(full ? 'id, number, title, description, category' : 'id, number, title')
    .in('id', ids);
  if (error) throw error;
  return Object.fromEntries(data.map((b) => [b.id, b]));
}

async function attachBehaviors(rows, orgId, full = false, known = null) {
  return applyBehaviors(rows, await behaviorMap(rows, full, known));
}

function applyBehaviors(rows, byId) {
  return rows.map((r) => ({
    ...r,
    behaviors: (r.behavior_ids ?? []).map((id) => byId[id]).filter(Boolean).sort((a, b) => a.number - b.number)
  }));
}

/** Every page of a query. The database returns at most 1,000 rows at a time. */
async function allPages(query) {
  const out = [];
  for (;;) {
    const { data, error } = await query().range(out.length, out.length + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/**
 * Sessions, recognition and stories older than `before`, without their text:
 * what badges, streaks and counts need. shapeHistory gives each row the shape
 * the lists use, marked `slim`; a list that shows one asks for the rest
 * (ctx.ensure('history')).
 */
export async function getActivityHistory(orgId, before) {
  const [iterations, recognitions, stories] = await Promise.all([
    allPages(() => supabase.from('iterations').select(HISTORY_COLUMNS.iterations).eq('org_id', orgId).lt('held_at', before)
      .order('held_at', { ascending: false }).order('id')),
    allPages(() => postsBetween(supabase.from('recognitions').select(HISTORY_COLUMNS.recognitions).eq('org_id', orgId), { before })),
    allPages(() => postsBetween(supabase.from('stories').select(HISTORY_COLUMNS.stories).eq('org_id', orgId), { before }))
  ]);
  const posted = (rows) => rows.filter((r) => !r.is_draft);
  return { iterations: posted(iterations), recognitions: posted(recognitions), stories: posted(stories) };
}

// Every column but the long ones: notes, the run's blocks, summaries and bodies.
const HISTORY_COLUMNS = {
  iterations: 'id, org_id, ritual_id, system_category_id, team_id, behavior_ids, recorded_by, recorded_by_name, run_by, run_by_name, run_seconds, ' +
    'held_at, created_at, started_at, status, live_here, live_invites, async_until, parent_id, rhythm_id, scheduled_for, ' +
    'practiced_org, practiced_team_ids, practiced_user_ids, about_item_id, about_kind, about_id, is_draft, is_example, archived',
  recognitions: 'id, org_id, behavior_id, author_id, author_name, recipient, recipient_user_id, title, created_at, is_draft, is_example, archived',
  stories: 'id, org_id, behavior_id, tie, value_id, theme_id, author_id, author_name, created_at, is_draft, is_example, archived'
};

export function shapeHistory(raw, { behaviors, rituals, systems }) {
  const map = (rows) => Object.fromEntries((rows ?? []).map((r) => [r.id, r]));
  const b = map(behaviors), r = map(rituals), s = map(systems), runs = map(raw?.iterations);
  const about = (x) => ({ ...x, slim: true, behaviors: b[x.behavior_id] ?? null, attachments: [] });
  return {
    iterations: applyBehaviors((raw?.iterations ?? []).map((it) => {
      const parent = runs[it.parent_id];
      return { ...it, slim: true, ritual: r[it.ritual_id] ?? null, system: s[it.system_category_id] ?? null, attachments: [],
        parentSystem: s[parent?.system_category_id] ?? null, parentAt: parent?.held_at ?? null };
    }), b),
    recognitions: (raw?.recognitions ?? []).map(about),
    stories: (raw?.stories ?? []).map((x) => ({ ...about(x), story_attachments: [] }))
  };
}

// Name the link: a session also points at the ritual or system its proposals are about, and a bare embed is refused as ambiguous.
const RITUAL_RAN = 'rituals!iterations_ritual_id_fkey';
const SYSTEM_RAN = 'system_categories!iterations_system_category_id_fkey';
const ITERATION_SELECT =
  `*, ${RITUAL_RAN} ( id, name, cadence, owner, description, practice, applies_to_all ), ` +
  `${SYSTEM_RAN} ( id, name ), iteration_attachments ( * )`;

/** `since` keeps recent sessions, plus any draft or unfinished one whatever its date; `before` the older ones. */
export async function listIterations(orgId, { behaviorId, ritualId, since = null, before = null, behaviors = null } = {}) {
  const data = await allPages(() => {
    let q = supabase
      .from('iterations')
      .select(ITERATION_SELECT)
      .eq('org_id', orgId)
      .order('held_at', { ascending: false }).order('id');
    if (ritualId) q = q.eq('ritual_id', ritualId);
    if (behaviorId) q = q.contains('behavior_ids', [behaviorId]);
    if (since) q = q.or(`held_at.gte."${since}",is_draft.is.true,status.in.(live,open)`);
    if (before) q = q.lt('held_at', before);
    return q;
  });
  const rows = data.map((it) => ({
    ...it, ritual: it.rituals, system: it.system_categories, attachments: it.iteration_attachments ?? []
  }));
  // Parents and behaviors are looked up together. `behaviors` may be a list, or
  // a promise of one that is still loading.
  const [, map] = await Promise.all([attachParents(rows), Promise.resolve(behaviors).then((known) => behaviorMap(rows, false, known).catch(() => ({})))]);
  return applyBehaviors(rows, map);
}

/**
 * A ritual run inside a system session gets `parentSystem` (the session's
 * system) and `parentAt` (its date), so a list can say "in Meetings". Sessions
 * not in the list are looked up in one query.
 */
async function attachParents(rows) {
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const missing = [...new Set(rows.map((r) => r.parent_id).filter((id) => id && !byId[id]))];
  if (missing.length) {
    const { data } = await supabase.from('iterations')
      .select(`id, held_at, ${SYSTEM_RAN} ( id, name )`).in('id', missing);
    for (const p of data ?? []) byId[p.id] = { ...p, system: p.system_categories };
  }
  for (const r of rows) {
    if (!r.parent_id) continue;
    r.parentSystem = byId[r.parent_id]?.system ?? null;
    r.parentAt = byId[r.parent_id]?.held_at ?? null;
  }
}

export async function getIteration(id) {
  const { data, error } = await supabase
    .from('iterations')
    .select(`*, ${RITUAL_RAN} ( * ), ${SYSTEM_RAN} ( id, name ), iteration_attachments ( * )`)
    .eq('id', id).single();
  if (error) throw error;
  const [row] = await attachBehaviors([{ ...data, ritual: data.rituals, system: data.system_categories,
    attachments: data.iteration_attachments ?? [] }], data.org_id, true);
  // A system run shows the template it followed.
  if (row.system && row.behavior_ids?.length) {
    const { data: p } = await supabase
      .from('placements')
      .select('template, artifact, owner, cadence')
      .eq('system_category_id', row.system_category_id)
      .in('behavior_id', row.behavior_ids)
      .limit(1);
    if (p?.[0]) row.system = { ...row.system, ...p[0] };
  }
  // A system session lists the rituals included in it; a ritual run inside a
  // session knows which session it was part of.
  if (row.system) {
    const { data: kids } = await supabase.from('iterations')
      .select(`id, ritual_id, run_seconds, held_at, created_at, ${RITUAL_RAN} ( id, name )`).eq('parent_id', row.id);
    row.included = (kids ?? []).map((k) => ({ id: k.id, ritualId: k.ritual_id, name: k.rituals?.name ?? 'Ritual', runSeconds: k.run_seconds, createdAt: k.created_at }));
  } else if (row.parent_id) {
    await attachParents([row]);
  }
  return row;
}

export async function deleteIteration(id) {
  await deleteRecord('iteration', id);
}

/* ------------------------------------------------- single records by id */

export async function getStory(id) {
  const { data, error } = await supabase
    .from('stories').select('*, behaviors ( * ), story_attachments ( * )').eq('id', id).single();
  if (error) throw error;
  return { ...data, behavior: data.behaviors };
}

export async function getRecognition(id) {
  const { data, error } = await supabase
    .from('recognitions').select('*, behaviors ( * ), recognition_attachments ( * )').eq('id', id).single();
  if (error) throw error;
  return { ...data, behavior: data.behaviors, attachments: data.recognition_attachments ?? [] };
}

export async function getRitual(id) {
  const { data, error } = await supabase
    .from('rituals').select('*, behavior_rituals ( behaviors ( id, number, title ) ), ritual_systems ( system_category_id )')
    .eq('id', id).single();
  if (error) throw error;
  return {
    ...data, behaviors: data.behavior_rituals.map((b) => b.behaviors).filter(Boolean),
    systemIds: (data.ritual_systems ?? []).map((s) => s.system_category_id)
  };
}

/* ---------------------------------------------------------------- measures */

export async function listMeasures(orgId) {
  const { data, error } = await supabase
    .from('measures').select('*').eq('org_id', orgId).order('position');
  if (error) throw error;
  return data;
}

export async function createMeasure(orgId, fields) {
  const { data, error } = await supabase
    .from('measures').insert({ org_id: orgId, ...fields }).select().single();
  if (error) throw error;
  return data;
}

export async function updateMeasure(id, fields) {
  const { error } = await supabase.from('measures').update(fields).eq('id', id);
  if (error) throw error;
}

export async function deleteMeasure(id) {
  const { error } = await supabase.from('measures').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------------- pulse */

/** A few behaviors to rate now, or with { all: true } every one left this round. */
export async function getPulseAssignment(orgId, { all = false } = {}) {
  const { data, error } = await supabase.rpc('pulse_assignment', { p_org: orgId, p_all: all });
  if (error) throw error;
  return data;
}

export async function getPulseStatus(orgId) {
  const { data, error } = await supabase.rpc('pulse_status', { p_org: orgId });
  if (error) throw error;
  return data;
}

/**
 * The database picks the round and checks each behavior, so the browser only
 * says which behaviors and what score. Returns where the pulse stands after.
 */
export async function submitPulse(orgId, answers) {
  const scores = Object.fromEntries(Object.entries(answers).map(([id, s]) => [id, Number(s)]));
  const { data, error } = await supabase.rpc('submit_pulse', { p_org: orgId, p_answers: scores });
  if (error) throw error;
  return data;
}

/** Admins: the share of active members who must rate everything to close a round. */
export async function setPulseClosePct(orgId, pct) {
  const { data, error } = await supabase.rpc('set_pulse_close_pct', { p_org: orgId, p_pct: pct });
  if (error) throw error;
  return data;
}

/** Admins: close the open round now, with the answers it has. */
export async function closePulseRound(orgId) {
  const { data, error } = await supabase.rpc('close_pulse_round', { p_org: orgId });
  if (error) throw error;
  return data;
}

/** Every round, newest first: the open one, then each closed one with its date. */
export async function listPulseRounds(orgId) {
  const { data, error } = await supabase.rpc('pulse_round_history', { p_org: orgId });
  if (error) throw error;
  return data ?? [];
}

/* -------------------------------------------- bulk apply and reordering */

export async function setRitualBehaviors(ritualId, behaviorIds) {
  // Only what changed is written, so the ritual's history stays readable.
  const { data: have, error: readErr } = await supabase.from('behavior_rituals').select('behavior_id').eq('ritual_id', ritualId);
  if (readErr) throw readErr;
  const gone = have.map((x) => x.behavior_id).filter((id) => !behaviorIds.includes(id));
  if (gone.length) {
    const { error } = await supabase.from('behavior_rituals').delete().eq('ritual_id', ritualId).in('behavior_id', gone);
    if (error) throw error;
  }
  const fresh = behaviorIds.filter((id) => !have.some((x) => x.behavior_id === id));
  if (!fresh.length) return;
  const { error } = await supabase.from('behavior_rituals')
    .insert(fresh.map((behavior_id) => ({ behavior_id, ritual_id: ritualId })));
  if (error) throw error;
}

export async function reorderBehaviors(orgId, orderedIds) {
  // Two passes: park the numbers out of the way, then set them, so the
  // unique (org_id, number) constraint never collides mid-update.
  for (const [i, id] of orderedIds.entries()) {
    await supabase.from('behaviors').update({ number: 1000 + i }).eq('id', id);
  }
  for (const [i, id] of orderedIds.entries()) {
    const { error } = await supabase.from('behaviors').update({ number: i + 1 }).eq('id', id);
    if (error) throw error;
  }
}

/* ------------------------------------------- joining: three ways in */

/**
 * Creating an organization and its first account needs the service role, so
 * it runs in the signup function, which also seeds the example content.
 */
export async function createPortal(fields) {
  const data = await invokeFunction('signup', { action: 'create-portal', ...fields, source: getSource(), invite: invitedBy() });
  // The function returns a session the browser can adopt.
  if (data?.session) await supabase.auth.setSession(data.session);
  return data;
}

/** The page behind an emailed confirmation link: what it is, its button, and a new one if it has expired. */
export const linkInfo = (token) => invokeFunction('signup', { action: 'link-info', token });
export const renewLink = (token) => invokeFunction('signup', { action: 'link-renew', token });
export async function openLink(token, password) {
  const data = await invokeFunction('signup', { action: 'link-open', token, password });
  if (data?.session) await supabase.auth.setSession(data.session);
  return data;
}

export async function listOrganizationNames() {
  const { data, error } = await supabase.rpc('organization_names');
  if (error) throw error;
  return data ?? [];
}

export async function requestAccess(fields) {
  const data = await invokeFunction('signup', { action: 'request-access', ...fields });
  return data;
}

/** My own request to join an organization, while it waits. */
export async function getMyRequest() {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase.from('access_requests').select('id, org_id').eq('user_id', user?.id).eq('status', 'pending').limit(1);
  if (error) throw error;
  return data[0] ?? null;
}
const rpcOrThrow = async (name, args) => { const { data, error } = await supabase.rpc(name, args); if (error) throw error; return data; };
export const cancelMyRequest = () => rpcOrThrow('cancel_my_request');
export const orgInviteInfo = (token) => rpcOrThrow('org_invite_info', { p_token: token });
export const acceptOrgInvite = (token) => rpcOrThrow('accept_org_invite', { p_token: token });
/** Combined Team Culture Check results in this organization: every team's for leaders and admins, your own surveys for a member. */
export const listTeamChecks = (orgId) => rpcOrThrow('team_checks', { p_org: orgId });
/** The open surveys of the teams you are on. */
export const listMyTeamChecks = (orgId) => rpcOrThrow('my_team_checks', { p_org: orgId });
/** Surveys carried from before this organization existed; only its champion's own. */
export const claimTeamChecks = (orgId) => rpcOrThrow('check_claim', { p_org: orgId });
export const listInvitedPeople = (orgId) => rpcOrThrow('check_invited', { p_org: orgId });

export async function listAccessRequests(orgId) {
  const { data, error } = await supabase
    .from('access_requests').select('*').eq('org_id', orgId).eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data.map((r) => ({ ...r, at: r.created_at }));
}

export async function approveRequest(requestId, role = 'member') {
  const data = await invokeFunction('manage-users', { action: 'approve-request', requestId, role });
  return data;
}

export async function declineRequest(requestId) {
  const { error } = await supabase
    .from('access_requests').update({ status: 'declined' }).eq('id', requestId);
  if (error) throw error;
}

/** Supabase sends its own reset mail; the app just asks for it. */
export async function requestPasswordReset(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(String(email).trim().toLowerCase(), {
    // The slash matters: Supabase only returns people to addresses on its
    // allow list, and https://site/** does not match https://site?reset=1.
    redirectTo: `${window.location.origin}/?reset=1`
  });
  if (error) throw error;
  return { sent: true, hosted: true };
}

/** Supabase announces a recovery sign-in; this passes that on to the app. */
export function onPasswordRecovery(callback) {
  if (!supabase) return { unsubscribe() {} };
  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') callback();
  });
  return data.subscription;
}

export async function resetPassword({ password }) {
  // The link in the email signs the browser in, so this is a normal update.
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
  return true;
}

export async function clearExampleContent(orgId) {
  // The example history first, then what it hangs from.
  for (const table of ['iterations', 'recognitions', 'stories', 'award_grants', 'award_types', 'teams', 'rituals']) {
    await supabase.from(table).delete().eq('org_id', orgId).eq('is_example', true);
  }
  await supabase.from('behaviors').delete().eq('org_id', orgId).eq('is_example', true);
  await supabase.from('values_').delete().eq('org_id', orgId).eq('is_example', true);
  await supabase.from('system_categories').delete().eq('org_id', orgId).eq('is_example', true);
  const { error } = await supabase
    .from('organizations').update({ has_example_content: false }).eq('id', orgId);
  if (error) throw error;
}

/**
 * Everyone in the organization who takes portal email, with their team, for
 * filling a share from a team (R7.2). People who opted out are left off.
 */
export async function listTeamEmails(orgId) {
  const [{ data, error }, { data: tm }] = await Promise.all([
    supabase.from('memberships').select('user_id, email, display_name, team_id, email_opt_out, inactive').eq('org_id', orgId),
    supabase.from('team_members').select('team_id, user_id').eq('org_id', orgId).is('left_on', null)
  ]);
  if (error) throw error;
  const teamsOf = {};
  for (const r of tm ?? []) (teamsOf[r.user_id] ??= []).push(r.team_id);
  return (data ?? []).filter((m) => m.email && !m.email_opt_out && !m.inactive)
    .map((m) => ({ userId: m.user_id, email: m.email, name: m.display_name, teamId: m.team_id, teamIds: teamsOf[m.user_id] ?? [] }));
}

/** Anyone can stop portal email; account and billing email still arrive. */
export async function setEmailOptOut(optOut) {
  const { error } = await supabase.rpc('set_my_email_opt_out', { p_opt_out: !!optOut });
  if (error) throw error;
}

/** Meeting emails (invites, RSVPs, check-ins, status, items owned, recaps): on unless turned off. */
export async function setMeetingEmails(on) {
  const { error } = await supabase.rpc('set_my_meeting_emails', { p_on: !!on });
  if (error) throw error;
}

/** Miles's brief the day before a rhythm meets: on unless turned off (or meeting emails are off). */
export async function setBriefEmails(on) {
  const { error } = await supabase.rpc('set_my_brief_emails', { p_on: !!on });
  if (error) throw error;
}

/** Emails asking for your answers to an async run, and its reminder: on unless turned off. */
export async function setAsyncEmails(on) {
  const { error } = await supabase.rpc('set_my_async_emails', { p_on: !!on });
  if (error) throw error;
}

/** The daily digest of what happened on what you follow: on unless turned off. */
export async function setDigestEmails(on) {
  const { error } = await supabase.rpc('set_my_digest_emails', { p_on: !!on });
  if (error) throw error;
}

/** Replying to an email to answer: on unless turned off. */
export async function setEmailReplies(on) {
  const { error } = await supabase.rpc('set_my_email_replies', { p_on: !!on });
  if (error) throw error;
}

/** What the record says: a team's monthly cards, newest first. */
export async function listTeamCards(teamId) {
  const { data, error } = await supabase.from('team_cards').select('id, month, patterns, suggestion, made_at')
    .eq('team_id', teamId).order('month', { ascending: false }).limit(12);
  if (error) throw error;
  return data;
}

/** Last month's card for a team, made by Miles now if it hasn't been. */
export const makeTeamCard = (teamId) => invokeFunction('rhythm-emails', { teamCard: teamId });

/** Personal reminders by email (due tomorrow, overdue, Friday codes and numbers): off unless turned on. */
export async function setReminders(on) {
  const { error } = await supabase.rpc('set_my_reminders', { p_on: !!on });
  if (error) throw error;
}

/** A rhythm's own address for scribe notes; only whoever runs it can see it. */
export async function getNotesAddress(rhythmId) {
  const r = await invokeFunction('rhythm-emails', { notesAddress: rhythmId });
  return r.address;
}

/** Scribe notes sent to a rhythm's address, waiting as drafts (newest first). */
export async function listScribeImports(rhythmId) {
  const { data, error } = await supabase.from('scribe_imports').select('*')
    .eq('rhythm_id', rhythmId).eq('status', 'draft').order('received_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** Applies a draft (its notes go into the session's notes) or dismisses it. */
export const settleScribeImport = (id, status, iterationId = null, extra = {}) =>
  invokeFunction('rhythm-emails', { settleImport: { id, status, iterationId, ...extra } });

/** A session's Capture drafts waiting for review, newest first. */
export async function listSessionDrafts(iterationId) {
  const { data, error } = await supabase.from('scribe_imports').select('*').eq('iteration_id', iterationId).eq('status', 'draft').order('received_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** A pasted or uploaded transcript (or meeting summary): Miles drafts the session's record from it. */
export const addTranscript = (iterationId, { text, name = null, kind = 'transcript' }) =>
  invokeFunction('email-inbound', { transcript: { iterationId, text, name, kind } });

/** The rituals recorded as run inside a session. */
export async function listSessionRituals(sessionId) {
  const { data, error } = await supabase.from('iterations').select('id, ritual_id, behavior_ids').eq('parent_id', sessionId);
  if (error) throw error;
  return data ?? [];
}

/** Capture on or off for a rhythm (or your own yes, for a one-to-one); everyone invited is told when it goes on. */
export async function setCapture(rhythmId, on) {
  const { data, error } = await supabase.rpc('set_capture', { p_rhythm: rhythmId, p_on: !!on });
  if (error) throw new Error(error.message);
  if (data?.capture && !data.capture_told_at) await invokeFunction('rhythm-emails', { captureNotice: rhythmId }).catch(() => {});
  return data;
}

/** Check-ins and comments saved for a rhythm's session date before it runs, newest first. */
export async function listRhythmAnswers(rhythmId, onDate) {
  const { data, error } = await supabase.from('rhythm_answers').select('ritual_id, user_id, answer, via, answered_at')
    .eq('rhythm_id', rhythmId).eq('on_date', onDate).order('answered_at', { ascending: false });
  if (error) throw error;
  return data;
}

/** What your emailed replies to a session changed, oldest first, with what each email said. */
export async function listMyEmailChanges(iterationId) {
  const { data, error } = await supabase.from('email_changes').select('id, inbound_id, kind, label, ritual_id, item_id, created_at, undone_at')
    .eq('iteration_id', iterationId).order('created_at');
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((c) => c.inbound_id))];
  const { data: mails } = ids.length ? await supabase.from('inbound_emails').select('id, body, subject, received_at').in('id', ids) : { data: [] };
  return { changes: data ?? [], mails: mails ?? [] };
}

/** An Undo link from a reply's email: needs no sign-in, the link is the key. */
export async function undoEmailChange(id) {
  return invokeFunction('email-inbound', { undo: id });
}

/** Everyone in the org with an address, their teams, and whether they take async emails. */
export async function listAsyncEmails(orgId) {
  const [{ data, error }, { data: tm }] = await Promise.all([
    supabase.from('memberships').select('user_id, email, display_name, async_emails, meeting_emails, inactive').eq('org_id', orgId),
    supabase.from('team_members').select('team_id, user_id').eq('org_id', orgId).is('left_on', null)
  ]);
  if (error) throw error;
  const teamsOf = {};
  for (const r of tm ?? []) (teamsOf[r.user_id] ??= []).push(r.team_id);
  return (data ?? []).filter((m) => m.email && !m.inactive)
    .map((m) => ({ userId: m.user_id, email: m.email, name: m.display_name, on: m.async_emails !== false, meetingOn: m.meeting_emails !== false, teamIds: teamsOf[m.user_id] ?? [] }));
}

/** The last time a story, recognition or award was emailed by hand: { sent_at, recipients }, or null. */
export async function lastEmailed(kind, id) {
  const { data } = await supabase.from('record_emails').select('sent_at, recipients').eq('kind', kind).eq('record_id', id)
    .order('sent_at', { ascending: false }).limit(1);
  return data?.[0] ?? null;
}

/** Send a rhythm's Before or After ritual for a date now; a test goes only to you, a preview sends nothing. */
export const sendRhythmEmail = (body) => invokeFunction('rhythm-emails', body);

/** What a rhythm has sent: one row per ritual and session date. */
export async function listRhythmSends(rhythmId) {
  const { data, error } = await supabase.from('rhythm_sends').select('ritual_id, part, on_date, sent_at, recipients')
    .eq('rhythm_id', rhythmId).order('on_date', { ascending: false }).limit(200);
  if (error) throw error;
  return data;
}

/**
 * Which emails this person takes, from one read of their own row. Everything is
 * on unless turned off, except reminders, which are off until turned on.
 */
export async function getMyEmailPrefs() {
  const user = await localUser();
  const { data: rows } = await supabase.from('memberships')
    .select('email_opt_out, meeting_emails, brief_emails, async_emails, email_replies, reminders, digest_emails, week_emails, weekly_off, weekly_teams, weekly_me')
    .eq('user_id', user?.id ?? '').limit(1);
  const m = rows?.[0] ?? {};
  return {
    shares: !m.email_opt_out, meetings: m.meeting_emails !== false, briefs: m.brief_emails !== false,
    async: m.async_emails !== false, replies: m.email_replies !== false, reminders: m.reminders === true, digest: m.digest_emails !== false, week: m.week_emails !== false,
    weeklyOff: m.weekly_off ?? [], weeklyTeams: m.weekly_teams !== false, weeklyMe: m.weekly_me !== false
  };
}

/** Hosted rotation: the database advances the featured behavior on the org's cadence. */
export async function setBotwCadence(orgId, { cadence, day }) {
  const { error } = await supabase.from('organizations')
    .update({ botw_cadence: cadence, botw_day: Math.min(28, Math.max(1, Number(day) || 1)), weekly_set_at: new Date().toISOString() })
    .eq('id', orgId);
  if (error) throw error;
}

export async function deleteStory(id) {
  await deleteRecord('story', id);
}

export async function deleteRecognition(id) {
  await deleteRecord('recognition', id);
}

/* ----------------------------------------------------------------- billing */

export async function getBilling(orgId) {
  const { data, error } = await supabase.rpc('billing_status', { p_org: orgId });
  if (error) throw error;
  if (!data) return null;
  // The database answers who has access (access_state); the same rules in
  // billing.js give the screens their wording and dates.
  const today = new Date().toISOString().slice(0, 10);
  const org = data.org ?? {};
  // The bundle (R11.18); null until the database has it.
  const { data: bundles } = await supabase.rpc('bundle_status', { o: orgId });
  if (bundles?.bundle) {
    org.bundle_name = BUNDLE[bundles.bundle].name;
    org.bundle_price = priceAt(bundles.prices, bundles.bundle, org.billing_cycle ?? 'monthly', bundles.people);
  }
  return {
    bundles,
    ...data, today, org,
    state: accessState(org, today),
    trial_ends_at: org.trial_ends_at, trial_used: !!org.trial_used,
    has_payment_method: !!org.has_payment_method, card_last4: org.card_last4 ?? null,
    override: org.override_kind ? {
      kind: org.override_kind, plan: org.override_plan, until: org.override_until, note: org.override_note
    } : null,
    clock_offset: 0
  };
}

/** Super user: what this organization is charged. The trigger refuses anyone else. */
export async function setBillingRates(orgId, rates) {
  const { error } = await supabase.from('organizations').update(rates).eq('id', orgId);
  if (error) throw error;
}

/** Super user: set any billing field by hand. */
export async function setBillingStatus(orgId, fields) {
  const clean = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v === '' ? null : v]));
  if (clean.paid_through !== undefined) clean.pending_change = null;
  const { error } = await supabase.from('organizations').update(clean).eq('id', orgId);
  if (error) throw error;
  await supabase.from('billing_events').insert({ org_id: orgId, kind: 'set-by-super', detail: clean });
}

/** Super user: an arrangement that wins over Stripe until its date. */
export async function setOverride(orgId, { kind, plan, until, note }) {
  const row = kind
    ? { override_kind: kind, override_plan: plan || 'unlimited', override_until: until, override_note: note ?? '' }
    : { override_kind: null, override_plan: null, override_until: null, override_note: null };
  const { error } = await supabase.from('organizations').update(row).eq('id', orgId);
  if (error) throw error;
  await supabase.from('billing_events').insert({
    org_id: orgId, kind: kind ? 'override-set' : 'override-cleared', detail: row
  });
}

/** The champion picks a plan and term; the first time, it starts the 30-day trial. */
export async function choosePlan(orgId, { plan, cycle }) {
  return invokeFunction('billing', { action: 'choose-plan', orgId, plan, cycle });
}

/**
 * Hands off to Stripe Checkout to collect a card and billing address. Stripe
 * works out the tax and holds the first charge until the trial ends.
 */
export async function addPaymentMethod(orgId) {
  const data = await invokeFunction('billing', {
    action: 'checkout', orgId, returnUrl: window.location.origin + window.location.pathname
  });
  if (data?.url) window.location.href = data.url;
  return data;
}

/** Stripe's own page for changing the card, reading invoices and receipts. */
export async function manageBilling(orgId) {
  const data = await invokeFunction('billing', {
    action: 'portal', orgId, returnUrl: window.location.origin + window.location.pathname
  });
  if (data?.url) window.location.href = data.url;
  return data;
}


/** A 30-day trial of the unlimited plan, for an organization that never had one. */
export async function startTrial(orgId) {
  return invokeFunction('billing', { action: 'start-trial', orgId });
}

/** Prices on the sign-in page and for new organizations. Readable signed out. */
export async function getPlatformPricing() {
  const { data, error } = await supabase.rpc('get_platform_pricing');
  if (error) throw error;
  return data;
}

/* Bundles (R11.18). */

/** Brings Stripe's head count in step. Never fails the change that called it: the daily job repeats it. */
export function syncPeople(orgId) {
  return invokeFunction('billing', { action: 'sync-people', orgId }).catch(() => null);
}
export const seatQuote = (orgId, adding = 1) => call('seat_quote', { o: orgId, adding });
export const peopleQuote = (orgId, adding) => invokeFunction('billing', { action: 'people-quote', orgId, adding });
export const approvePeople = (orgId, n) => call('approve_people', { o: orgId, n });
export const quoteBundle = (orgId, bundle, cycle) => invokeFunction('billing', { action: 'quote', orgId, bundle, cycle });
export const chooseBundle = (orgId, fields) => invokeFunction('billing', { action: 'choose-bundle', orgId, ...fields });
export const keepPlan = (orgId) => invokeFunction('billing', { action: 'keep-plan', orgId });
export async function buyMiles(orgId, pack) {
  const data = await invokeFunction('billing', { action: 'buy-miles', orgId, pack, returnUrl: window.location.origin + window.location.pathname });
  if (data?.url) window.location.href = data.url;
}
export const superSetBundle = (orgId, fields) => call('super_set_bundle', { o: orgId, p: fields });
export async function getBundlePricing() {
  const { data, error } = await supabase.rpc('get_bundle_pricing');
  if (error) throw error;
  return data;
}
export async function setBundlePricing(bundles) {
  const { error } = await supabase.from('platform_settings').update({ bundles }).eq('id', 1);
  if (error) throw error;
}
/** The multiplier on extra Miles is left out of the public prices. */
export async function getAllBundlePricing() {
  const { data, error } = await supabase.from('platform_settings').select('bundles').eq('id', 1).single();
  if (error) throw error;
  return data.bundles;
}
export async function getMilesAllowances() {
  const { data, error } = await supabase.from('ai_plan_limits').select('plan, monthly_allowance_usd');
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r.plan, Number(r.monthly_allowance_usd)]));
}
export async function setMilesAllowance(plan, usd) {
  const { error } = await supabase.from('ai_plan_limits').update({ monthly_allowance_usd: usd }).eq('plan', plan);
  if (error) throw error;
}

export async function setPlatformPricing(rates) {
  const { error } = await supabase.from('platform_settings').update({ rates }).eq('id', 1);
  if (error) throw error;
}

/** Bring an inactive person back; the database refuses when the plan is full. */
export async function setMemberActive(userId, active, orgId) {
  const { error } = await supabase.from('memberships').update({ inactive: !active }).eq('user_id', userId);
  if (error) throw error;
  if (orgId) syncPeople(orgId);
}

/** Uploads the organization's logo to the public logos bucket. */
export async function setOrgLogo(orgId, file) {
  if (!file) {
    const { error } = await supabase.from('organizations').update({ logo_url: null }).eq('id', orgId);
    if (error) throw error;
    return null;
  }
  if (!/^image\/(png|jpeg|svg\+xml|webp|gif)$/.test(file.type)) throw new Error('Use a PNG, JPG, SVG or WebP image.');
  if (file.size > 1024 * 1024) throw new Error('Keep the logo under 1 MB.');
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${orgId}/logo-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from('logos').upload(path, file, { upsert: false, contentType: file.type, cacheControl: '31536000' });
  if (upErr) throw upErr;
  const { data } = supabase.storage.from('logos').getPublicUrl(path);
  const { error } = await supabase.from('organizations').update({ logo_url: data.publicUrl }).eq('id', orgId);
  if (error) throw error;
  return data.publicUrl;
}

export async function listBillingEvents(orgId) {
  const { data, error } = await supabase
    .from('billing_events').select('*').eq('org_id', orgId)
    .order('created_at', { ascending: false }).limit(12);
  if (error) throw error;
  return data.map((e) => ({ ...e, at: e.created_at, detail: e.detail }));
}

export async function resumeSubscription(orgId) {
  const data = await invokeFunction('billing', { action: 'resume', orgId });
  return data;
}

export async function cancelSubscription(orgId) {
  const data = await invokeFunction('billing', { action: 'cancel', orgId });
  return data;
}

export async function setAutoAdvance(orgId, on) {
  const { error } = await supabase
    .from('organizations').update({ auto_advance: on }).eq('id', orgId);
  if (error) throw error;
}

export async function setPulseCount(orgId, count) {
  const { error } = await supabase
    .from('organizations').update({ pulse_per_signin: count }).eq('id', orgId);
  if (error) throw error;
}

export async function setRecentWindow(orgId, days) {
  const { error } = await supabase.from('organizations').update({ recent_days: days }).eq('id', orgId);
  if (error) throw error;
}

/* ------------------------------------------------------ stories and sharing */

export async function listStories(orgId, opts = {}) {
  return allPages(() => postsBetween(supabase
    .from('stories')
    .select('*, behaviors ( id, number, title ), story_attachments ( * )')
    .eq('org_id', orgId), opts));
}

/** Stories and recognition, newest first: `since` keeps recent ones and any draft, `before` the older ones. */
function postsBetween(query, { behaviorId, since = null, before = null }) {
  let q = query.order('created_at', { ascending: false }).order('id');
  if (behaviorId) q = q.eq('behavior_id', behaviorId);
  if (since) q = q.or(`created_at.gte."${since}",is_draft.is.true`);
  if (before) q = q.lt('created_at', before);
  return q;
}

function attachmentKind(file) {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  return 'file';
}

/**
 * What a story is about: a behavior, or (with tie) the Purpose, the Vision, a
 * value or a theme. The other columns are cleared so only one holds.
 */
function storyTie({ behaviorId, tie, valueId, themeId }) {
  const t = tie || null;
  return {
    behavior_id: t ? null : (behaviorId || null), tie: t,
    value_id: t === 'value' ? (valueId || null) : null,
    theme_id: t === 'theme' ? (themeId || null) : null
  };
}

/**
 * Any member can add a story. Files go to the story-media bucket under
 * {org_id}/{story_id}/, which is what the storage policies key on.
 */
export async function createStory(orgId, { behaviorId, tie = null, valueId = null, themeId = null, body, authorName, files = [], isDraft = false, notifyTeam = false, from = null }) {
  const user = await localUser();
  const { data: story, error } = await supabase
    .from('stories')
    .insert({
      org_id: orgId,
      ...storyTie({ behaviorId, tie, valueId, themeId }),
      author_id: user.id,
      author_name: authorName,
      body,
      is_draft: !!isDraft,
      notify_team: !!notifyTeam,
      ...fromOf(from)
    })
    .select()
    .single();
  if (error) throw error;

  for (const file of files) {
    const path = `${orgId}/${story.id}/${Date.now()}-${file.name}`;
    const { error: upErr } = await supabase.storage
      .from('story-media')
      .upload(path, file, { contentType: file.type, upsert: false });
    if (upErr) throw upErr;

    const { error: rowErr } = await supabase.from('story_attachments').insert({
      story_id: story.id,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type,
      byte_size: file.size,
      kind: attachmentKind(file)
    });
    if (rowErr) throw rowErr;
  }
  return story;
}

/** Signed URLs so attachments render in the app without a public bucket. */
export async function signAttachment(path, seconds = 3600) {
  const { data, error } = await supabase.storage
    .from('story-media')
    .createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}

/**
 * Sends the story by email. The edge function re-checks membership, signs the
 * attachments for seven days and records the send in story_shares.
 */
export async function shareStoryByEmail(storyId, recipients, note) {
  const data = await invokeFunction('share-story', { storyId, recipients, note });
  return data;
}

/* ------------------------------------------------------------- recognition */

export async function listRecognitions(orgId, opts = {}) {
  const data = await allPages(() => postsBetween(supabase
    .from('recognitions')
    .select('*, behaviors ( id, number, title ), recognition_attachments ( * )')
    .eq('org_id', orgId), opts));
  return data.map((r) => ({ ...r, attachments: r.recognition_attachments ?? [] }));
}

export async function createRecognition(orgId, { behaviorId, recipient, recipientUserId = null, title = null, body, authorName, files = [], isDraft = false, notifyTeam = false, from = null }) {
  const user = await localUser();
  if (recipientUserId && recipientUserId === user.id) throw new Error('Recognition goes to someone else.');
  const { data: rec, error } = await supabase.from('recognitions').insert({
    org_id: orgId,
    behavior_id: behaviorId,
    author_id: user.id,
    author_name: authorName,
    recipient,
    recipient_user_id: recipientUserId,
    title: title || null,
    ...fromOf(from),
    body,
    is_draft: !!isDraft,
    notify_team: !!notifyTeam
  }).select().single();
  if (error) throw error;

  // Attachments were accepted by the form but never uploaded in hosted mode.
  for (const file of files) {
    const path = `${orgId}/recognitions/${rec.id}/${Date.now()}-${file.name}`;
    const { error: upErr } = await supabase.storage
      .from('story-media').upload(path, file, { contentType: file.type });
    if (upErr) throw upErr;
    const { error: rowErr } = await supabase.from('recognition_attachments').insert({
      recognition_id: rec.id, storage_path: path, file_name: file.name,
      mime_type: file.type, byte_size: file.size, kind: attachmentKind(file)
    });
    if (rowErr) throw rowErr;
  }
  return rec;
}

/* ------------------------------------------------------------- measurement */

/**
 * Average and spread per behavior for one round; the open round when none is
 * given. `responses` are the answers in the score, 0 until 3 people have
 * answered; `answers` is how many have.
 */
export async function getPulse(orgId, round = null) {
  const { data, error } = await supabase.rpc('pulse_results', { p_org: orgId, p_round: round });
  if (error) throw error;
  return data ?? [];
}

/** One closed round: each person's set of answers, numbered, with nothing to say whose. */
export async function getPulseSheets(orgId, round) {
  const { data, error } = await supabase.rpc('pulse_answer_sheets', { p_org: orgId, p_round: round });
  if (error) throw error;
  return data ?? [];
}

/* ================================================================== R1 */

/** Avatars are in a public bucket, so a picture is one plain URL. */
function avatarUrl(path) {
  if (!path) return null;
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
}

/* ----------------------------------------------------------------- people */

/** Members plus the super user, with team and picture: everyone a page can name. */
export async function listPeople(orgId) {
  const { data, error } = await supabase.rpc('org_people', { p_org: orgId });
  if (error) throw error;
  return (data ?? []).map((p) => ({ ...p, avatar_url: avatarUrl(p.avatar_path) }));
}

/**
 * The file arrives already cropped and shrunk by the profile dialog. A new
 * name each time, so browsers and the CDN never show the old face.
 */
export async function uploadMyAvatar(orgId, file) {
  const user = await localUser();
  const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  const path = `${orgId}/${user.id}/avatar-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from('avatars').upload(path, file, { contentType: file.type, upsert: false, cacheControl: '31536000' });
  if (upErr) throw upErr;

  const { data: old } = await supabase.storage.from('avatars').list(`${orgId}/${user.id}`);
  const { error } = await supabase.rpc('set_my_avatar', { p_path: path });
  if (error) throw error;
  // Tidy up earlier pictures. Failing here leaves a stray file, nothing more.
  const stale = (old ?? []).map((f) => `${orgId}/${user.id}/${f.name}`).filter((p) => p !== path);
  if (stale.length) await supabase.storage.from('avatars').remove(stale);
  return avatarUrl(path);
}

export async function removeMyAvatar(orgId) {
  const user = await localUser();
  const { error } = await supabase.rpc('set_my_avatar', { p_path: null });
  if (error) throw error;
  const { data: old } = await supabase.storage.from('avatars').list(`${orgId}/${user.id}`);
  if (old?.length) await supabase.storage.from('avatars').remove(old.map((f) => `${orgId}/${user.id}/${f.name}`));
}

/* ------------------------------------------------------------------ teams */

export async function listTeams(orgId) {
  const { data, error } = await supabase
    .from('teams').select('*').eq('org_id', orgId).order('name');
  if (error) throw error;
  return data;
}

/** Everyone's time on every team you can see: who, which team, joined, left, added by. */
export async function listTeamMembers(orgId) {
  const { data, error } = await supabase
    .from('team_members').select('id, team_id, user_id, joined_on, left_on, added_by, seen_at')
    .eq('org_id', orgId).order('joined_on');
  if (error) throw error;
  return data ?? [];
}

/** A new team. Whoever starts it joins it, unless they start it for someone else. */
export async function createTeam(orgId, name, { purpose = null, isPrivate = false, join = true } = {}) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('Name the team.');
  const { data, error } = await supabase
    .from('teams').insert({ org_id: orgId, name: clean, purpose: purpose?.trim() || null, private: !!isPrivate })
    .select().single();
  if (error) {
    if (error.code === '23505') throw new Error(`There is already a team called ${clean}.`);
    throw error;
  }
  if (join) {
    const user = await localUser();
    const { data: me } = await supabase.from('memberships').select('user_id').eq('org_id', orgId).eq('user_id', user.id).maybeSingle();
    if (me) await addToTeam(orgId, data.id, user.id);
  }
  return data;
}

/** Asking to join a closed team, and answering. */
export async function listJoinRequests(orgId) {
  const { data, error } = await supabase.from('team_join_requests').select('*').eq('org_id', orgId);
  if (error) throw error;
  return data ?? [];
}
export async function askToJoin(orgId, teamId) {
  const user = await localUser();
  const { error } = await supabase.from('team_join_requests').upsert({ org_id: orgId, team_id: teamId, user_id: user.id }, { onConflict: 'team_id,user_id', ignoreDuplicates: true });
  if (error) throw error;
}
export async function dropJoinRequest(teamId, userId) {
  const { error } = await supabase.from('team_join_requests').delete().eq('team_id', teamId).eq('user_id', userId);
  if (error) throw error;
}

export async function updateTeam(teamId, fields) {
  const row = {};
  if (fields.name !== undefined) row.name = String(fields.name).trim();
  if (fields.purpose !== undefined) row.purpose = fields.purpose?.trim() || null;
  if (fields.isPrivate !== undefined) row.private = !!fields.isPrivate;
  if (fields.closed !== undefined) row.closed = !!fields.closed;
  if (fields.archived !== undefined) { row.archived = !!fields.archived; row.archived_at = fields.archived ? new Date().toISOString() : null; }
  if (row.name !== undefined) row.is_example = false;
  const { data, error } = await supabase.from('teams').update(row).eq('id', teamId).select().single();
  if (error) {
    if (error.code === '23505') throw new Error(`There is already a team called ${row.name}.`);
    throw error;
  }
  return data;
}


/** Join a team yourself, or add someone to it. Adding someone tells them. */
export async function addToTeam(orgId, teamId, userId) {
  const { error } = await supabase.from('team_members').insert({ org_id: orgId, team_id: teamId, user_id: userId });
  if (error) {
    if (error.code === '23505') return;   // already on it
    throw error;
  }
}

/** Leave a team: 'removed' (as if never on it) or 'left' (as of today). */
export async function leaveTeam(teamId) {
  const { data, error } = await supabase.rpc('leave_team', { p_team: teamId });
  if (error) throw error;
  return data;
}

/** Take someone off a team: gone entirely if they joined today, else as of today. */
export async function removeFromTeam(member) {
  const today = todayISO();
  const q = member.joined_on >= today
    ? supabase.from('team_members').delete().eq('id', member.id)
    : supabase.from('team_members').update({ left_on: today }).eq('id', member.id);
  const { error } = await q;
  if (error) throw error;
}

/** "Keep": you've seen that you were added. */
export async function keepTeam(memberId) {
  const { error } = await supabase.from('team_members').update({ seen_at: new Date().toISOString() }).eq('id', memberId);
  if (error) throw error;
}

/* ------------------------------------------------------------------ notices */

/** Files on these items. */
export async function listItemFiles(itemIds) {
  if (!itemIds.length) return [];
  const { data, error } = await supabase.from('item_attachments').select('*').in('item_id', itemIds).order('created_at');
  if (error) throw error;
  return data ?? [];
}

/** Who has read these notices. */
export async function listNoticeReads(itemIds) {
  if (!itemIds.length) return [];
  const { data, error } = await supabase.from('notice_reads').select('item_id, user_id, read_at').in('item_id', itemIds);
  if (error) throw error;
  return data ?? [];
}

/** The notices you've read, for the count on your name badge. */
export async function listMyNoticeReads() {
  const user = await localUser();
  const { data, error } = await supabase.from('notice_reads').select('item_id').eq('user_id', user.id);
  if (error) throw error;
  return (data ?? []).map((r) => r.item_id);
}

export async function markNoticesRead(itemIds) {
  if (!itemIds.length) return;
  const user = await localUser();
  const { error } = await supabase.from('notice_reads')
    .upsert(itemIds.map((item_id) => ({ item_id, user_id: user.id })), { onConflict: 'item_id,user_id', ignoreDuplicates: true });
  if (error) throw error;
}

/** Archive a team; its open items go to the org ('org'), another team ('team'), or stay ('keep'). */
/** Delete an archived team for good (admins and up). Its notices and items stay with the org; team awards go with it. */
export async function deleteTeam(teamId) {
  const { data, error } = await supabase.from('teams').delete().eq('id', teamId).eq('archived', true).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Only an archived team can be deleted, by an admin.');
}

export async function archiveTeam(teamId, move = 'keep', toTeamId = null) {
  const { data, error } = await supabase.rpc('archive_team', { p_team: teamId, p_move: move, p_to: toTeamId });
  if (error) throw new Error(error.message);
  return data;
}

/* ----------------------------------------------------------- awards */

export async function listAwardTypes(orgId) {
  const { data, error } = await supabase
    .from('award_types')
    .select('*, award_type_values ( value_id )')
    .eq('org_id', orgId)
    .order('created_at');
  if (error) throw error;
  return data.map((a) => ({ ...a, valueIds: (a.award_type_values ?? []).map((v) => v.value_id) }));
}

export async function saveAwardType(orgId, fields) {
  const row = {
    org_id: orgId,
    name: String(fields.name ?? '').trim(),
    description: fields.description?.trim() || null,
    grantable_to: fields.grantable_to ?? 'both',
    grant_cap: fields.grant_cap ? Number(fields.grant_cap) : null,
    cap_period: fields.grant_cap ? fields.cap_period ?? 'quarter' : null,
    active: fields.active ?? true,
    // Editing an example award makes it yours, so clearing examples leaves it.
    is_example: false
  };
  if (!row.name) throw new Error('Name the award.');
  if (!fields.valueIds?.length) throw new Error('Pick at least one Value this award stands for.');

  const q = fields.id
    ? supabase.from('award_types').update(row).eq('id', fields.id)
    : supabase.from('award_types').insert(row);
  const { data, error } = await q.select().single();
  if (error) throw error;

  await supabase.from('award_type_values').delete().eq('award_type_id', data.id);
  const { error: vErr } = await supabase.from('award_type_values')
    .insert(fields.valueIds.map((value_id) => ({ award_type_id: data.id, value_id })));
  if (vErr) throw vErr;
  return data;
}

const GRANT = '*, award_types ( *, award_type_values ( value_id ) ), award_grant_recipients ( user_id ), award_grant_attachments ( * )';
const shapeGrant = (g) => ({
  ...g,
  award: g.award_types
    ? { ...g.award_types, valueIds: (g.award_types.award_type_values ?? []).map((v) => v.value_id) }
    : null,
  recipients: (g.award_grant_recipients ?? []).map((r) => r.user_id),
  attachments: g.award_grant_attachments ?? []
});

export async function listAwardGrants(orgId) {
  const { data, error } = await supabase.from('award_grants').select(GRANT).eq('org_id', orgId).order('granted_at', { ascending: false });
  if (error) throw error;
  return data.map(shapeGrant);
}

export async function getAwardGrant(id) {
  const { data, error } = await supabase.from('award_grants').select(GRANT).eq('id', id).single();
  if (error) throw error;
  return shapeGrant(data);
}

/* ---------------------------------------------- one shape for every record */

/** What led to a new story, recognition or award: { kind, id } of a run, recognition or award. */
const fromOf = (from) => (from?.kind && from?.id ? { from_kind: from.kind, from_id: from.id } : {});

/**
 * Any record in one shape: title, status, date, by, for, ties, led from,
 * led to, comments and history. The same for items, runs, stories,
 * recognition and awards.
 */
export async function getRecord(kind, id) {
  const { data, error } = await supabase.rpc('get_record', { p_kind: kind, p_id: id });
  if (error) throw error;
  return data;
}

/** Everything tied to a behavior, value, theme, team, rock or measure, newest first. */
export async function recordsTied(kind, id) {
  const { data, error } = await supabase.rpc('records_tied', { p_kind: kind, p_id: id });
  if (error) throw error;
  return data ?? [];
}

export async function addComment(orgId, kind, recordId, body, parentId = null, behaviorIds = null, part = null) {
  const { error } = await supabase.from('record_comments').insert({ org_id: orgId, kind, record_id: recordId, body: body.trim(), ...(parentId ? { parent_id: parentId } : {}), ...(behaviorIds?.length ? { behavior_ids: behaviorIds } : {}), ...(part ? { part } : {}) });
  if (error) throw new Error(/row-level|policy|permission/i.test(error.message) ? "You can't comment on that." : error.message);
}

/** Agree, Thanks or Insightful on a record, or on one comment of it. The same one again takes it back; null clears it. */
export async function react(kind, id, commentId, reaction) {
  const { error } = await supabase.rpc('react', { p_kind: kind, p_id: id, p_comment: commentId ?? null, p_reaction: reaction ?? null });
  if (error) throw new Error(/cannot|policy|permission/i.test(error.message) ? "You can't react to that." : error.message);
}

export async function setFollow(kind, id, on) {
  const { error } = await supabase.rpc('set_follow', { p_kind: kind, p_id: id, p_on: !!on });
  if (error) throw new Error(/cannot|policy|permission/i.test(error.message) ? "You can't follow that." : error.message);
}

const friendly = (error, no) => new Error(/cannot|policy|permission|row-level/i.test(error.message) ? no : error.message);

/** A proposal on a record: a way to solve an issue. Anyone in the org, any time. */
/** A comment becomes a proposal under its author's name: its author, or whoever can choose (R10.9). */
export async function promoteComment(commentId) {
  const { data, error } = await supabase.rpc('promote_comment', { p_comment: commentId });
  if (error) throw friendly(error, "You can't make that a proposal.");
  return data;
}

export async function addProposal(orgId, kind, recordId, body, type = 'solution', more = {}) {
  const { error } = await supabase.from('proposals').insert({ org_id: orgId, kind, record_id: recordId, body: body.trim(), type, ...more });
  if (error) throw friendly(error, "You can't propose on that.");
}

/** An admin adopts a proposal on a behavior: a draft new behavior or a draft change, and optionally the Proposal Adopted award. */
export async function adoptProposal(id, { title = null, body = null, comment = null, award = false } = {}) {
  const { data, error } = await supabase.rpc('adopt_proposal', { p_id: id, p_title: title, p_body: body, p_comment: comment, p_award: award });
  if (error) throw friendly(error, "You can't adopt that.");
  return data;
}

/** An admin adopts a proposal on a ritual: a draft change to its cadence or practice. */
export async function adoptRitualProposal(id, { cadence = null, practice = null, description = null, comment = null } = {}) {
  const { data, error } = await supabase.rpc('adopt_ritual_proposal', { p_id: id, p_cadence: cadence, p_practice: practice, p_description: description, p_comment: comment });
  if (error) throw friendly(error, "You can't adopt that.");
  return data;
}

/** An admin adopts a change to a value, in the name and words they settle on. It applies at once. */
export async function adoptValueProposal(id, { name, description, comment = null, keepDraftId = null } = {}) {
  const { data, error } = await supabase.rpc('adopt_value_proposal', { p_id: id, p_name: name, p_description: description, p_comment: comment });
  if (error) throw new Error(error.message);
  if (keepDraftId) await keepAsDraft('values_', keepDraftId);
  return data;
}

/** Adopts a proposal on a system or rhythm: its words wait as a change to make with Edit. */
export async function adoptPracticeProposal(id, { body = null, comment = null } = {}) {
  const { data, error } = await supabase.rpc('adopt_practice_proposal', { p_id: id, p_body: body, p_comment: comment });
  if (error) throw new Error(error.message);
  return data;
}

/** The change is made, or dropped: it stops waiting. */
export async function finishPracticeChange(id) {
  const { error } = await supabase.rpc('finish_practice_change', { p_change: id });
  if (error) throw new Error(error.message);
}

export async function publishRitualChange(id, discard = false) {
  const { error } = await supabase.rpc('publish_ritual_change', { p_change: id, p_discard: discard });
  if (error) throw new Error(error.message);
}

export async function publishBehavior(id) {
  const { error } = await supabase.from('behaviors').update({ is_draft: false, draft_source: null }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function publishBehaviorChange(id, discard = false, keepDraftId = null) {
  const { error } = await supabase.rpc('publish_behavior_change', { p_change: id, p_discard: discard });
  if (error) throw new Error(error.message);
  if (keepDraftId && !discard) await keepAsDraft('behaviors', keepDraftId);
}

/** Mentions of you, replies to you, and activity on what you follow. */
/** Unread posts on team threads: what a team's card and your name badge count. */
export async function listTeamUnread(orgId) {
  const { data, error } = await supabase.from('notifications').select('id, record_id').eq('org_id', orgId).eq('record_kind', 'team').is('read_at', null);
  if (error) throw error;
  return data ?? [];
}

export async function getInbox(orgId) {
  const { data, error } = await supabase.rpc('inbox', { p_org: orgId });
  if (error) throw error;
  return data ?? { unread: 0, items: [] };
}

export async function inboxRead(orgId, ids = null) {
  const { error } = await supabase.rpc('inbox_read', { p_org: orgId, p_ids: ids });
  if (error) throw error;
}

/** Counts for every record a list shows: reactions, comments, proposals, rounds. */
export async function listRecordCounts(orgId) {
  const { data, error } = await supabase.rpc('record_counts', { p_org: orgId });
  if (error) throw error;
  return data ?? {};
}

/** Who has had a proposal adopted, for fluency. */
export async function listAdoptedProposals(orgId) {
  const { data, error } = await supabase.rpc('adopted_proposals', { p_org: orgId });
  if (error) throw error;
  return data ?? [];
}

/** Support or Concern (with what would change your mind); null takes the vote back. */
export async function voteProposal(id, vote, changeMind = null) {
  const { error } = await supabase.rpc('vote_proposal', { p_id: id, p_vote: vote ?? null, p_change_mind: changeMind });
  if (error) throw friendly(error, "You can't vote on that.");
}

export async function withdrawProposal(id) {
  const { error } = await supabase.rpc('withdraw_proposal', { p_id: id });
  if (error) throw error;
}

/** Choose a proposal: the Decision, an optional commitment for its proposer, the issue Solved. */
export async function chooseProposal(id, { comment = null, commitTitle = null, commitOwner = null, commitDue = null, decisionTitle = null } = {}) {
  const { data, error } = await supabase.rpc('choose_proposal', { p_id: id, p_comment: comment, p_commit_title: commitTitle, p_commit_owner: commitOwner, p_commit_due: commitDue, p_decision_title: decisionTitle });
  if (error) throw friendly(error, 'Only the owner can choose.');
  return data;
}

export async function editComment(id, body) {
  const { error } = await supabase.from('record_comments').update({ body: body.trim() }).eq('id', id);
  if (error) throw new Error(/row-level|policy|permission/i.test(error.message) ? 'Only whoever wrote it can change it.' : error.message);
}

export async function deleteComment(id) {
  const { error } = await supabase.from('record_comments').delete().eq('id', id);
  if (error) throw new Error(/row-level|policy|permission/i.test(error.message) ? 'Only whoever wrote it, or an admin, can delete it.' : error.message);
}

export async function grantAward(orgId, { awardTypeId, recipientUserId = null, teamId = null, citation, recipientName, files = [], isDraft = false, from = null }) {
  if (!!recipientUserId === !!teamId) throw new Error('An award goes to one person or one team.');
  if (!String(citation ?? '').trim()) throw new Error('Write the citation: what they did.');
  const user = await localUser();
  if (recipientUserId === user.id) throw new Error('An award goes to someone else.');
  const { data, error } = await supabase.from('award_grants').insert({
    org_id: orgId, award_type_id: awardTypeId,
    recipient_user_id: recipientUserId, team_id: teamId, recipient_name: recipientName,
    granted_by: user.id, granted_by_name: user.user_metadata?.display_name ?? user.email,
    citation: citation.trim(), is_draft: !!isDraft, ...fromOf(from)
  }).select().single();
  // The cap and recipient rules live in a trigger; its message is the useful part.
  if (error) throw new Error(error.message?.replace(/^.*?ERROR:\s*/, '') || 'That award could not be given.');

  for (const file of files) {
    const path = `${orgId}/awards/${data.id}/${Date.now()}-${file.name}`;
    const { error: upErr } = await supabase.storage
      .from('story-media').upload(path, file, { contentType: file.type });
    if (upErr) throw upErr;
    const { error: rowErr } = await supabase.from('award_grant_attachments').insert({
      grant_id: data.id, storage_path: path, file_name: file.name,
      mime_type: file.type, byte_size: file.size, kind: attachmentKind(file)
    });
    if (rowErr) throw rowErr;
  }
  return data;
}

/* ------------------------------------------------ sharing by email, R2 */

/** Same email function as stories; it formats each kind of record its own way. */
export const shareRecognitionByEmail = (id, recipients, note) =>
  invokeFunction('share-story', { kind: 'recognition', id, recipients, note });
export const shareAwardByEmail = (id, recipients, note) =>
  invokeFunction('share-story', { kind: 'award', id, recipients, note });

/* ---------------------------------------------------------------- fluency */

export async function listMyFluencyMarks(orgId) {
  // Having rated a behavior in any pulse round is a fluency step too. Both
  // queries run together; the session is read locally first.
  const auth = await localUser();
  const [{ data, error }, { data: rated }] = await Promise.all([
    supabase.from('fluency_marks').select('behavior_id, step, marked_at').eq('org_id', orgId),
    supabase.from('pulse_responses').select('behavior_id').eq('org_id', orgId).eq('user_id', auth?.id ?? '')
  ]);
  if (error) throw error;
  const ids = [...new Set((rated ?? []).map((r) => r.behavior_id))];
  return [...data, ...ids.map((behavior_id) => ({ behavior_id, step: 'rated' }))];
}

/** Reading steps are recorded once; a repeat is a quiet no-op. */
export async function markFluency(orgId, behaviorId, step) {
  const user = await localUser();
  const { error } = await supabase.from('fluency_marks')
    .upsert({ user_id: user.id, behavior_id: behaviorId, org_id: orgId, step },
      { onConflict: 'user_id,behavior_id,step', ignoreDuplicates: true });
  if (error) throw error;
}

/* ---------------------------------------------------------- pulse history */

export async function getPulseSpreadByRound(orgId) {
  const { data, error } = await supabase.rpc('pulse_spread_by_round', { p_org: orgId });
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, spread: Number(r.spread) }));
}


/* ================================================================== R3 */
/* Editing, drafts and deleting. Row level security decides who may; these
   calls report plainly when the answer is no.                             */

const RECORDS = {
  story:       { table: 'stories',      files: 'story_attachments',       fk: 'story_id',       folder: (o, id) => `${o}/${id}` },
  recognition: { table: 'recognitions', files: 'recognition_attachments', fk: 'recognition_id', folder: (o, id) => `${o}/recognitions/${id}` },
  iteration:   { table: 'iterations',   files: 'iteration_attachments',   fk: 'iteration_id',   folder: (o, id) => `${o}/iterations/${id}` },
  award:       { table: 'award_grants', files: 'award_grant_attachments', fk: 'grant_id',       folder: (o, id) => `${o}/awards/${id}` }
};

const NOT_ALLOWED = 'Only the person who made it, the culture champion or an admin can change that.';
const clean = (e) => new Error(e?.message?.replace(/^.*?ERROR:\s*/, '') || 'That could not be saved.');

async function uploadRecordFiles(kind, orgId, id, files = []) {
  const r = RECORDS[kind];
  for (const file of files) {
    const path = `${r.folder(orgId, id)}/${Date.now()}-${file.name}`;
    const { error: upErr } = await supabase.storage.from('story-media').upload(path, file, { contentType: file.type });
    if (upErr) throw upErr;
    const { error } = await supabase.from(r.files).insert({
      [r.fk]: id, storage_path: path, file_name: file.name,
      mime_type: file.type, byte_size: file.size, kind: attachmentKind(file)
    });
    if (error) throw clean(error);
  }
}

async function removeRecordFiles(kind, fileIds = []) {
  if (!fileIds.length) return;
  const r = RECORDS[kind];
  const { data, error } = await supabase.from(r.files).delete().in('id', fileIds).select('storage_path');
  if (error) throw clean(error);
  const paths = (data ?? []).map((x) => x.storage_path);
  // The row is what the portal shows; a file left behind in storage is harmless.
  if (paths.length) await supabase.storage.from('story-media').remove(paths).catch(() => {});
}

async function updateRecord(kind, id, fields, { addFiles = [], removeFileIds = [] } = {}) {
  const r = RECORDS[kind];
  const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  let row;
  if (Object.keys(patch).length) {
    // Editing an example makes it yours, so clearing examples leaves it.
    patch.is_example = false;
    const { data, error } = await supabase.from(r.table).update(patch).eq('id', id).select();
    if (error) throw clean(error);
    if (!data?.length) throw new Error(NOT_ALLOWED);
    row = data[0];
  } else {
    const { data, error } = await supabase.from(r.table).select('*').eq('id', id).single();
    if (error) throw clean(error);
    row = data;
  }
  await removeRecordFiles(kind, removeFileIds);
  await uploadRecordFiles(kind, row.org_id, id, addFiles);
  return row;
}

async function deleteRecord(kind, id) {
  const r = RECORDS[kind];
  const { data: files } = await supabase.from(r.files).select('storage_path').eq(r.fk, id);
  const { data, error } = await supabase.from(r.table).delete().eq('id', id).select('id');
  if (error) throw clean(error);
  if (!data?.length) throw new Error('Only the person who made it, the culture champion or an admin can delete that.');
  const paths = (files ?? []).map((f) => f.storage_path);
  if (paths.length) await supabase.storage.from('story-media').remove(paths).catch(() => {});
}

const draftField = (isDraft) => (isDraft === undefined ? undefined : !!isDraft);

export const updateStory = (id, { behaviorId, tie, valueId, themeId, body, isDraft, notifyTeam, addFiles, removeFileIds }) =>
  updateRecord('story', id, {
    ...(behaviorId === undefined && tie === undefined ? {} : storyTie({ behaviorId, tie, valueId, themeId })),
    body, is_draft: draftField(isDraft),
    notify_team: notifyTeam === undefined ? undefined : !!notifyTeam
  }, { addFiles, removeFileIds });

export async function updateRecognition(id, { behaviorId, recipientUserId, recipient, title, body, isDraft, notifyTeam, addFiles, removeFileIds }) {
  return updateRecord('recognition', id, {
    behavior_id: behaviorId, recipient_user_id: recipientUserId, recipient,
    title: title === undefined ? undefined : (title || null), body, is_draft: draftField(isDraft),
    notify_team: notifyTeam === undefined ? undefined : !!notifyTeam
  }, { addFiles, removeFileIds });
}

export const updateIteration = (id, { behaviorIds, teamId, heldAt, notes, isDraft, addFiles, removeFileIds, runBy, runByName, practiced }) =>
  updateRecord('iteration', id, {
    behavior_ids: behaviorIds, team_id: teamId === undefined ? undefined : (teamId || null),
    held_at: heldAt, notes, is_draft: draftField(isDraft), run_by: runBy, run_by_name: runByName,
    ...(practiced ? { practiced_org: !!practiced.org, practiced_team_ids: practiced.teams ?? [], practiced_user_ids: practiced.people ?? [] } : {})
  }, { addFiles, removeFileIds });

/** Archive a story, recognition, award or session, or bring it back: off the lists until Archived is ticked. */
export async function archiveRecord(kind, id, on) {
  const { data, error } = await supabase.from(RECORDS[kind].table).update({ archived: !!on }).eq('id', id).select('id');
  if (error) throw clean(error);
  if (!data?.length) throw new Error(NOT_ALLOWED);
}

export const updateAwardGrant = (id, { citation, isDraft, grantedAt, addFiles, removeFileIds }) =>
  updateRecord('award', id, {
    citation: citation === undefined ? undefined : citation.trim(), is_draft: draftField(isDraft),
    granted_at: grantedAt ?? undefined
  }, { addFiles, removeFileIds });

export const deleteAwardGrant = (id) => deleteRecord('award', id);

/* ------------------------------------------------------------ Miles, the coach */

export async function askMiles({ thread_id, message, page, org_id }) {
  return invokeFunction('ai-coach', { thread_id, message, page, org_id });
}

/** One sentence about what someone did, back as a filled-in Recognize form. Nothing is saved. */
export async function draftRecognition(orgId, message) {
  return invokeFunction('ai-coach', { draft: 'recognition', message, org_id: orgId });
}

/** A document, read into suggestions in the shared import layout (R11.2). Nothing is saved. */
export async function draftFromDocument(orgId, { text = null, pdf = null, want }) {
  return invokeFunction('ai-coach', { draft: 'document', text, pdf, want, org_id: orgId });
}

/** The behaviors kept on the review screen: new ones as drafts, changes waiting to be published. */
export async function saveImportedBehaviors(orgId, rows) {
  const { data, error } = await supabase.rpc('save_imported_behaviors', { p_org: orgId, p_rows: rows });
  if (error) throw new Error(error.message);
  return data;
}

/* ------------------------------------------------- one thing into the next (R11.3) */

const call = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};
/** What is waiting on you: Home's list, and the Monday email. */
export const myWeek = (orgId) => call('my_week', { p_org: orgId });
/** A notice you close stays closed, on every device. */
export const dismissNotice = (key) => call('dismiss_notice', { p_key: key });
export async function isDismissed(key) {
  const { data, error } = await supabase.from('notice_dismissals').select('key').eq('key', key).limit(1);
  if (error) throw error;
  return data.length > 0;
}
/** A private link to your sessions, shown once. The database keeps only its fingerprint. */
export async function makeCalendarLink(app) {
  return `${URL}/functions/v1/calendar/${await call('make_calendar_link', { p_app: app })}.ics`;
}
export const myCalendar = () => call('my_calendar');
export const resetCalendarLinks = () => call('reset_calendar_links');
export const setWeekEmails = (on) => call('set_my_week_emails', { p_on: on });

/* ------------------------------------------------- the weekly email and team DRIs (R11.10) */

export const setMyWeekly = ({ on, off, teams, me }) => call('set_my_weekly', { p_on: on, p_off: off, p_teams: teams, p_me: me });
export const setTeamDri = (teamId, userId) => call('set_team_dri', { p_team: teamId, p_user: userId || null });
export const getWeeklyDesk = (orgId) => call('weekly_desk', { p_org: orgId });
export const weeklyEdit = (editionId, op, arg = null) => call('weekly_edit', { p_edition: editionId, p_op: op, p_arg: arg });
export const weeklyChangeLoses = (orgId, f) => call('weekly_change_loses', { p_org: orgId, p_on: f.weekly_enabled ?? null, p_day: f.weekly_day ?? null, p_time: f.weekly_time ?? null, p_every: f.weekly_every ?? null });
export const weeklyPreview = (orgId, test = false) => invokeFunction('rhythm-emails', { weeklyPreview: orgId, test });
/* Miles's recommendations (R11.11) */
export const recordMiles = (kind, id) => call('record_miles', { p_kind: kind, p_id: id });
export const listRecommendations = (orgId) => call('miles_list', { p_org: orgId });
export const declineProposal = (id, reason = null) => call('decline_proposal', { p_id: id, p_reason: reason });
export const lookForRecommendations = (orgId) => invokeFunction('rhythm-emails', { recommendLook: orgId });
/** What you were sent, or null: only your own can be read. */
export async function getWeeklyIssue(id) {
  const { data, error } = await supabase.from('weekly_issues').select('id, org_id, on_date, subject, content').eq('id', id).maybeSingle();
  if (error) throw error;
  return data;
}
/** Is a record still there for you to open? A failed check doesn't block opening it. */
export async function recordExists(kind, id) {
  const { data, error } = await supabase.rpc('record_label', { p_kind: kind, p_id: id });
  return !!error || !!data;
}
/** The concerns on a proposal, in words, never with a name. */
export const proposalConcerns = (id) => call('proposal_concerns', { p_id: id });
export const answerConcerns = (id, answers) => call('answer_concerns', { p_id: id, p_answers: answers });
export const checkDecision = (id, result, { note = null, again = null, reopen = false } = {}) =>
  call('check_decision', { p_id: id, p_result: result, p_note: note, p_again: again || null, p_reopen: reopen });
export const decisionMeasure = (id) => call('decision_measure', { p_id: id });

export async function listMilesThreads() {
  const { data, error } = await supabase.from('coach_threads')
    .select('id, title, updated_at').order('updated_at', { ascending: false }).limit(30);
  if (error) throw error;
  return data;
}

export async function getMilesThread(id) {
  const { data, error } = await supabase.from('coach_messages')
    .select('id, role, content, created_at, rating, actions').eq('thread_id', id).order('created_at');
  if (error) throw error;
  return data;
}

export async function rateMilesMessage(id, rating) {
  const { error } = await supabase.from('coach_messages').update({ rating }).eq('id', id);
  if (error) throw error;
}

export async function getAiUsage(orgId) {
  const { data, error } = await supabase.rpc('ai_usage', { p_org: orgId });
  if (error) throw error;
  return data;
}


/* ----------------------------------------------- the Workshop board (R11.13) */

/** One of the board's functions; every write goes through them. */
export const boardCall = (fn, args) => call(fn, args);
/** Every change bumps the board's row, so one listener keeps the screen current. */
export function subscribeBoard(orgId, onChange) {
  const ch = supabase.channel(`board:${orgId}:${Math.random().toString(36).slice(2, 8)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'boards', filter: `org_id=eq.${orgId}` }, (p) => onChange(p.new))
    .subscribe();
  return () => { supabase.removeChannel(ch); };
}
/** Small groups (R11.14): one row per run changes, and every screen reads it again. */
export function subscribeSg(orgId, onChange) {
  const ch = supabase.channel(`sg:${orgId}:${Math.random().toString(36).slice(2, 8)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'sg_runs', filter: `org_id=eq.${orgId}` }, (p) => onChange(p.new))
    .subscribe();
  return () => { supabase.removeChannel(ch); };
}
export const suggestSituations = (orgId, ritualId, list = null) => invokeFunction('ai-coach', { draft: 'situations', ritual_id: ritualId, list, org_id: orgId });
export const boardHelp = (orgId, boardId, kind, cardId = null) => invokeFunction('ai-coach', { draft: 'board', kind, board_id: boardId, card_id: cardId, org_id: orgId });
export const draftPracticeFor = (orgId, number) => invokeFunction('ai-coach', { draft: 'practice', behavior_number: number, org_id: orgId });

/* Platform admins: the tips list, and check completions, opt-ins and trials by source. */
export async function getCampaignList() {
  const { data, error } = await supabase.rpc('campaign_list');
  if (error) throw error;
  return data ?? [];
}

export async function getCampaignCounts() {
  const { data, error } = await supabase.rpc('campaign_counts');
  if (error) throw error;
  return data ?? [];
}
