/**
 * The four bundles (R11.18): the champion compares and changes them, buys more
 * Miles, and the super user overrides anything for one organization.
 */
import React, { useEffect, useState } from 'react';
import { quoteBundle, chooseBundle, keepPlan, addPaymentMethod, buyMiles, superSetBundle, listPackages } from '../lib/api.js';
import { money, longDate } from '../lib/billing.js';
import { confirmAction } from '../components/ui.jsx';
import { BUNDLES, BUNDLE, ANNUAL_EXTRAS, MILES_PACKS, turnsOff } from '../../supabase/functions/_shared/bundles.js';
import { TRIAL_USED, TRIAL_OVER } from '../../supabase/functions/_shared/miles.js';
import { boxed, pastLine, TERMS, billed, includedIn, sizeFor, sizeChoices, sizePrice, disabledNote, previewNote } from '../lib/sizes.js';

/** What to call the plan, or null to keep the older plans' names. */
export function planName(billing) {
  const b = billing?.bundles;
  if (!b || (b.legacy && !b.bundle && !b.override)) return null;
  if (b.effective) return BUNDLE[b.effective].name;
  if (billing.state?.status === 'trial') return 'Trial, everything';
  return BUNDLE[b.bundle]?.name ?? null;
}

export function BundlePlans({ ctx, billing, canAct, after, toast }) {
  const { org } = ctx;
  const b = billing.bundles;
  const [want] = useState(() => window.__cpPlanPick);   // chosen on /pricing: picked out here, never bought by itself
  useEffect(() => { window.__cpPlanPick = undefined; }, []);
  const [cycle, setCycle] = useState(want?.billing ?? billing.cycle ?? 'monthly');
  const [busy, setBusy] = useState(false);
  const current = { bundle: b.bundle, cycle: billing.cycle };
  const per = cycle === 'yearly' ? 'year' : 'month';
  const [picked, setPicked] = useState(want?.people ?? null);   // a carried size too small for them falls back below
  const sizes = sizeChoices(b.offer, b.people);
  // A preview only. A pick that no longer fits (people were added) falls back to the real size.
  const size = sizes.some((s) => s.id === picked && !s.disabled) ? picked : sizeFor(b.offer, b.people);
  const included = includedIn(b.offer);
  const tooSmall = disabledNote(b.offer, b.people);
  const preview = previewNote(b.offer, b.people, size);

  async function pick(id) {
    setBusy(true);
    try {
      const q = await quoteBundle(org.id, id, cycle);
      if (q.when === 'same') return toast('That is already your plan.');
      const price = `${money(q.price)} a ${per}, plus any tax, for ${q.people} ${q.people === 1 ? 'person' : 'people'}.`;
      const lost = b.bundle || b.legacy ? turnsOff(current, { bundle: id, cycle }) : [];
      const off = lost.length ? ` Turns off: ${lost.join('; ')}. Nothing is deleted, and it comes back if you upgrade.` : '';
      const body = q.when === 'period_end'
        ? `Takes effect ${longDate(q.on)}; until then nothing changes. Then ${price}${off}`
        : q.when === 'checkout'
          ? `${price} Stripe takes your card next. First charge ${longDate(q.first_charge)}.${off}`
          : q.first_charge
            ? `${price} Nothing is charged today; first charge ${longDate(q.first_charge)}. Applies at once.${off}`
            : `${money(q.due)} is charged now${q.tax ? `, ${money(q.tax)} tax included` : ''}, for the rest of this period. Then ${price} Applies at once.`;
      const ok = await confirmAction({
        title: `${q.when === 'period_end' ? 'Change to' : 'Choose'} ${BUNDLE[id].name}, billed ${billed(cycle)}?`,
        action: q.when === 'period_end' ? 'Schedule the change' : q.when === 'checkout' ? 'Continue to payment' : 'Confirm', danger: false, body
      });
      if (!ok) return;
      const r = await chooseBundle(org.id, { bundle: id, cycle, proration_date: q.proration_date });
      if (r.when === 'payment') {
        if (r.url) window.location.href = r.url;
        else toast('The payment did not go through, so nothing changed. Update the card and try again.', 9000);
        return;
      }
      if (r.when === 'checkout') { await addPaymentMethod(org.id); return; }
      await after(r.when === 'period_end' ? `Scheduled for ${longDate(r.on)}.` : `${BUNDLE[id].name} is on.`);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <section>
      <div className="sectionhead">
        <h2>Plans</h2>
        <span className="note">Each includes the one before. You have {b.people} {b.people === 1 ? 'person' : 'people'}</span>
      </div>
      {b.pending_bundle && (
        <div className="notice infonotice cardline">
          <span>Changes to {BUNDLE[b.pending_bundle]?.name}, billed {billed(b.pending_cycle)}, on {longDate(b.pending_on)}.</span>
          {canAct && <button className="btn ghost small" onClick={async () => {
            try { await keepPlan(org.id); await after('Your plan stays as it is.'); } catch (e) { toast(e.message); }
          }}>Keep my current plan</button>}
        </div>
      )}
      <div className="termrow" role="group" aria-labelledby="bundle-people">
        <span className="choicelabel" id="bundle-people">People</span>
        {sizes.map((s) => (
          <button key={s.id} className={size === s.id ? 'btn small chosen' : 'btn ghost small'} aria-pressed={size === s.id} disabled={s.disabled}
            aria-describedby={s.disabled ? 'bundle-toosmall' : undefined} onClick={() => setPicked(s.id)}>{s.label}</button>
        ))}
      </div>
      {tooSmall && <p className="meta" id="bundle-toosmall">{tooSmall}</p>}
      <div className="termrow" role="group" aria-labelledby="bundle-billing">
        <span className="choicelabel" id="bundle-billing">Billing</span>
        {TERMS.map((t) => (
          <button key={t.id} className={cycle === t.id ? 'btn small chosen' : 'btn ghost small'} aria-pressed={cycle === t.id} onClick={() => setCycle(t.id)}>{t.label}</button>
        ))}
      </div>
      <p className={cycle === 'yearly' ? 'meta annualnote' : 'meta'}>Every annual plan also includes {ANNUAL_EXTRAS}.</p>
      {preview && <p className="notice infonotice" role="status">{preview}</p>}
      <div className="plangrid bundlegrid">
        {BUNDLES.map((x) => {
          const mine = b.bundle === x.id && billing.cycle === cycle;
          const price = sizePrice(b.offer, x.id, cycle, size, b.people);
          return (
            <div key={x.id} className={mine || want?.plan === x.id ? 'plancard chosenplan' : 'plancard'}>
              <h4>{x.name}</h4>
              <div className="planprices">
                <div><span className="pp">{money(price.total)}</span><span className="pl">per {per}, plus tax</span></div>
              </div>
              <ul className="feat">
                {x.rank > 1 && <li>Everything in {BUNDLES[x.rank - 2].name}</li>}
                {x.adds.map((a) => <li key={a}>{a}</li>)}
                {size === 'over' && (
                  <li className="past">
                    {pastLine({ included }, price.extra, cycle)}
                    {price.extraCount > 0 && `, ${price.extraCount} more now: ${money(price.extraCount * price.extra)}`}
                  </li>
                )}
              </ul>
              <div className="btnrow">
                {canAct && <button className={mine ? 'btn small chosen' : 'btn small'} disabled={mine || busy} onClick={() => pick(x.id)}>{mine ? 'Your plan' : `Choose ${x.name}`}</button>}
              </div>
            </div>
          );
        })}
      </div>
      <p className="meta">Each person after {b.offer.included} is {money(b.offer[`extra_${cycle}`])} a {per}. You are asked before anyone raises the bill.</p>
    </section>
  );
}

export function MilesCredit({ ctx, billing, canAct, toast }) {
  const b = billing.bundles;
  const full = billing.state.full;
  const trial = billing.state.status === 'trial';
  const over = billing.state.status === 'trial_ended';
  const left = b.month_left_pct;
  let now;
  if (over) now = `${TRIAL_OVER} You can buy more, or choose a plan.`;
  else if (!full) now = 'No allowance while the plan isn’t current.';
  else if (trial) now = left > 0 ? `About ${left}% of your trial’s Miles credit is left.` : TRIAL_USED;
  else now = left > 0 ? `About ${left}% of this month’s allowance is left.` : 'This month’s allowance is used up.';
  return (
    <section>
      <div className="sectionhead"><h2>Miles</h2><span className="note">{trial ? 'One amount for the whole trial' : over ? 'No included credit after a trial' : 'The allowance resets on the 1st'}</span></div>
      <p>
        {now}
        {Number(b.credit_left) > 0 && ` Extra credit: ${money(b.credit_left)} of what you bought is left${full || over ? '' : ', kept until your plan is current'}.`}
      </p>
      {!trial && !over && <p className="meta">Your plan’s Miles credit starts fresh on the 1st and doesn’t carry over. Credit you buy does.</p>}
      {canAct && b.can_buy_miles && (
        <>
          <p className="meta">
            {trial ? 'Extra Miles are used after the trial’s credit, and are still yours after the trial.'
              : over ? 'Extra Miles are yours until you use them.'
                : 'Extra Miles are used after the month’s allowance.'}
          </p>
          <div className="btnrow">
            {MILES_PACKS.map((n) => (
              <button key={n} className="btn ghost small" onClick={() => buyMiles(ctx.org.id, n).catch((e) => toast(e.message))}>Buy {money(n)}</button>
            ))}
          </div>
        </>
      )}
      {!canAct && (full || over) && <p className="meta">Ask your culture champion to buy more.</p>}
    </section>
  );
}

/** One number, saved when you leave the box; empty goes back to the bundle's. */
function Own({ label, value, hint, onSave }) {
  return (
    <div>
      <label className="fl">{label}
        <input type="text" inputMode="decimal" defaultValue={boxed(value) ?? ''} key={String(value)} placeholder={String(boxed(hint) ?? '')}
          onBlur={(e) => {
            const v = e.target.value.trim();
            const n = v === '' ? null : Number(v);
            if (n !== null && !(Number.isFinite(n) && n >= 0)) return;
            if (n !== (value ?? null)) onSave(n);
          }} />
      </label>
    </div>
  );
}

export function SuperBundle({ ctx, billing, after, toast }) {
  const b = billing.bundles;
  const [packages, setPackages] = useState([]);
  useEffect(() => { listPackages().then(setPackages).catch(() => {}); }, []);
  if (!b) return null;
  const save = async (fields, msg = 'Saved.') => {
    try { await superSetBundle(ctx.org.id, fields); await after(msg); } catch (e) { toast(e.message); }
  };
  const prices = b.org_prices ?? {};
  const without = (obj, k) => Object.fromEntries(Object.entries(obj).filter(([x]) => x !== k));
  const setTop = (k) => (n) => save({ prices: n === null ? without(prices, k) : { ...prices, [k]: n } });
  const setOne = (id, k) => (n) => save({ prices: { ...prices, [id]: n === null ? without(prices[id] ?? {}, k) : { ...(prices[id] ?? {}), [k]: n } } });
  const features = [...packages.filter((p) => p.systems?.length).map((p) => [p.key, p.name]), ['three_year_context', 'Three-year context']];

  return (
    <section>
      <div className="sectionhead"><h2>Custom Plan</h2></div>
      <p className="meta">For this organization only. Anything left empty follows Standard Plans.</p>
      <div className="panel">
        <p className="meta">Pays for: {BUNDLE[b.bundle]?.name ?? (b.legacy ? 'an older plan' : 'nothing yet')}.</p>
        <label className="fl">Features of
          <select className="field" value={b.override ?? ''} onChange={(e) => save({ bundle: e.target.value || null })}>
            <option value="">What they pay for</option>
            {BUNDLES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <div className="settinggrid">
          {features.map(([key, name]) => (
            <label key={key} className="fl">{name}
              <select className="field" value={b.features?.[key] === undefined ? '' : String(b.features[key])}
                onChange={(e) => save({ features: e.target.value === '' ? without(b.features ?? {}, key) : { ...b.features, [key]: e.target.value === 'true' } })}>
                <option value="">As the plan</option>
                <option value="true">On</option>
                <option value="false">Off</option>
              </select>
            </label>
          ))}
        </div>
        <Own label={billing.state.status === 'trial' ? 'Miles for the whole trial, $ at cost' : 'Miles a month, $ at cost'} value={b.miles_allowance}
          hint={billing.state.status === 'trial' ? 'As the trial' : 'As the plan'} onSave={(n) => save({ miles_allowance: n })} />
      </div>
      <p className="meta">Their own plan prices, which win over what they locked in. Stripe takes a new price from the next charge. A Miles allowance set here is used exactly, never doubled.</p>
      <div className="settinggrid">
        {BUNDLES.map((x) => (
          <div key={x.id} className="panel">
            <h4 className="paneltitle">{x.name}</h4>
            {[['monthly', 'a month'], ['yearly', 'a year']].map(([c, per]) => (
              <div key={c} className="tworow">
                <Own label={`Up to 9, ${per}`} value={prices[x.id]?.[`small_${c}`]} hint={b.offer[x.id][`small_${c}`]} onSave={setOne(x.id, `small_${c}`)} />
                <Own label={`Larger, ${per}`} value={prices[x.id]?.[`large_${c}`]} hint={b.offer[x.id][`large_${c}`]} onSave={setOne(x.id, `large_${c}`)} />
              </div>
            ))}
          </div>
        ))}
        <div className="panel">
          <h4 className="paneltitle">People</h4>
          <Own label="Covered by the larger price" value={prices.included} hint={b.offer.included} onSave={setTop('included')} />
          <Own label="Each added person, a month" value={prices.extra_monthly} hint={b.offer.extra_monthly} onSave={setTop('extra_monthly')} />
          <Own label="Each added person, a year" value={prices.extra_yearly} hint={b.offer.extra_yearly} onSave={setTop('extra_yearly')} />
        </div>
      </div>
    </section>
  );
}
