/**
 * What people read about Miles credit (R11.23), for the server's refusals and
 * the screens. `u` is ai_usage's answer.
 */
export const TRIAL_USED = 'Your trial\u2019s Miles credit is used up.';
export const TRIAL_OVER = 'Your trial has ended, so there\u2019s no included Miles credit.';

const buyMore = (u) => (u.can_buy ? 'You can buy more in Admin, Plan and billing.' : 'Ask your culture champion to buy more.');

/** How much of the organization's credit one person may use in a day; miles_day_share in the database. */
export const DAY_SHARE = { trial: 0.2, other: 0.3 };

/** Why this person can use no more today, or null. The culture champion has no daily limit. */
export function outForToday(u) {
  if (!(u.daily_cap > 0) || u.mine_today < u.daily_cap) return null;
  const trial = u.access === 'trial';
  const pct = Math.round(100 * DAY_SHARE[trial ? 'trial' : 'other']);
  return `You've reached today's limit for ${u.coach_name}: ${pct}% of your organization's ${trial ? 'trial credit' : 'allowance'} a day. It resets tomorrow.`;
}

/** Why there is no credit to use, or null when there is some. */
export function outOfCredit(u) {
  const out = u.spent >= u.allowance;   // true too when there is no allowance at all
  if (u.access === 'trial_ended') return out ? `${TRIAL_OVER} ${u.can_buy ? 'You can buy more, or choose a plan.' : 'Ask your culture champion to buy more.'}` : null;
  if (u.access === 'trial') return out ? `${TRIAL_USED} ${buyMore(u)}` : null;
  if (u.allowance <= 0) return `Your plan has no ${u.coach_name} allowance.`;
  return out ? `Your organization has used this month's ${u.coach_name} allowance. It resets on the 1st. ${buyMore(u)}` : null;
}

/** The line under the chat box, or null. The buying link or words follow it. */
export function meterNote(u) {
  if (!u) return null;
  const left = u.allowance > 0 ? Math.max(0, 1 - u.spent / u.allowance) : 0;
  if (u.access === 'trial_ended') {
    if (left === 0) return TRIAL_OVER;
    return left < 0.2 ? 'Your bought Miles credit is almost used up.' : null;
  }
  if (u.access === 'trial') {
    if (left === 0) return TRIAL_USED;
    return left < 0.2 ? 'Your organization has used most of the trial\u2019s Miles credit.' : null;
  }
  if (!(u.allowance > 0) || left >= 0.2) return null;
  return left === 0 ? "This month's allowance is used up." : "Your organization has used most of this month's allowance.";
}
