/** Money as the portal takes and shows it: whole US dollars. */
const MONEY_MAX = 999999999999;   // what numeric(14,2) holds

export const formatMoney = (n) => `$${Math.round(Number(n)).toLocaleString('en-US')}`;

/** "$40,000" or "40000" gives { value: 40000 }; nothing gives { value: null }; anything else gives { error }. */
export function parseMoney(text) {
  const s = String(text ?? '').trim();
  if (!s) return { value: null };
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.0{1,2})?$/.exec(s);
  if (!m) return { error: 'Write the budget as a number in whole dollars, such as 40,000.' };
  const value = Number(m[1].replace(/,/g, ''));
  return value > MONEY_MAX ? { error: 'That budget is too large.' } : { value };
}

/** The budgets added up, or null when none of them has one. */
export function budgetTotal(list) {
  const have = (list ?? []).filter((x) => x.budget !== null && x.budget !== undefined);
  return have.length ? have.reduce((sum, x) => sum + Number(x.budget), 0) : null;
}
