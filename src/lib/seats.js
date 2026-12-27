import { seatQuote, peopleQuote, approvePeople } from './api.js';
import { confirmAction } from '../components/ui.jsx';
import { money } from './billing.js';

/**
 * Before someone who raises the bill is added: says what it will cost and asks
 * (R11.18). False when they say no. The database refuses without the yes.
 */
export async function agreeToSeats(orgId, adding) {
  let q;
  try { q = await seatQuote(orgId, adding); } catch { return true; }   // the database still refuses
  if (!q?.raises) return true;
  const per = q.cycle === 'yearly' ? 'year' : 'month';
  const change = `This raises the bill from ${money(q.was)} to ${money(q.now)} a ${per}, plus any tax.`;
  if (!q.can_approve) throw new Error(`${change} Ask your culture champion to add this person.`);
  let due = 0;
  try { due = (await peopleQuote(orgId, adding))?.due ?? 0; } catch { /* the monthly figure still says what changes */ }
  const ok = await confirmAction({
    title: 'This person raises your bill', action: 'Agree and add', danger: false,
    body: change + (due > 0 ? ` ${money(due)} is charged now for the rest of this period.` : ' Nothing extra is charged today.')
  });
  if (ok) await approvePeople(orgId, q.to);
  return ok;
}
