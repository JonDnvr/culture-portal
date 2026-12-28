// The plan someone chose on /pricing, carried through the free trial's sign-up to the portal's plan screen. Only the
// values here are ever kept; anything else is ignored. Nothing is charged by it.
import { BUNDLE } from './bundles.js';

export function planChoice(x) {
  if (typeof x?.plan !== 'string' || !Object.hasOwn(BUNDLE, x.plan)) return null;
  return {
    plan: x.plan,
    ...(['small', 'large', 'over'].includes(x.people) ? { people: x.people } : {}),
    ...(['monthly', 'yearly'].includes(x.billing) ? { billing: x.billing } : {})
  };
}

/** The choice in an address's query, or null. */
export function choiceFrom(search) {
  const q = new URLSearchParams(search);
  return planChoice({ plan: q.get('plan'), people: q.get('people'), billing: q.get('billing') });
}

/** Where a new portal opens: the plan screen with the choice, or the home page. */
export function planScreen(x) {
  const c = planChoice(x);
  return c ? `/?open=billing:${c.plan}:${c.people ?? ''}:${c.billing ?? ''}` : '/';
}
