/**
 * A trial's next step on Home (R11.23): one notice at a time in the reminder bar, for the champion, admins and leaders.
 * What shows is decided by trialTips.js, which the guide and the tip emails use too.
 */
import { openHowto } from './reviewEvent.js';
import React, { useEffect, useState } from 'react';
import { trialTips, dismissNotice, claimTeamChecks, listTeamChecks, listMyTeamChecks, getAiUsage } from '../lib/api.js';
import { latestResults, newestResult, lowestCs, checkLinks } from '../lib/teamChecks.js';
import { tipFor, dismissLabel } from '../../supabase/functions/_shared/trialTips.js';
import { Reminder, useToast } from './ui.jsx';

const TIP_ROLES = ['champion', 'admin', 'leader'];

/** The facts for this person, the newest team result, and where their buttons go. */
export function useTrialTips(ctx) {
  const { org, role, term } = ctx;
  const [facts, setFacts] = useState(null);
  const [claimed, setClaimed] = useState(false);   // surveys from before the portal have been attached
  const [survey, setSurvey] = useState(null);      // the newest shared team result
  const [open, setOpen] = useState([]);            // team surveys I can answer
  const [usage, setUsage] = useState(null);
  const toast = useToast();
  useEffect(() => {
    let live = true;
    if (!TIP_ROLES.includes(role) || !org.trial_ends_at) return () => { live = false; };
    (async () => {
      // A survey run before this portal existed joins it first, so it counts.
      if (role === 'champion') {
        await claimTeamChecks(org.id).catch(() => {});
        if (live) setClaimed(true);
      }
      const f = await trialTips(org.id);
      if (!live || !f) return;
      setFacts(f);
      getAiUsage(org.id).then((u) => live && setUsage(u)).catch(() => {});
      listMyTeamChecks(org.id).then((r) => live && setOpen(r ?? [])).catch(() => {});
      const latest = newestResult(latestResults(await listTeamChecks(org.id)).map((t) => t.r));
      if (live) setSurvey(latest ?? null);
    })().catch(() => {});
    return () => { live = false; };
  }, [org.id, role]);

  const low = lowestCs(survey?.result).map((c) => c.name);
  const tip = tipFor(facts, { term, low });
  // My team's open survey, or else the private one.
  const links = checkLinks(open);
  const surveyHref = links.href ?? links.teams[0]?.href;
  const system = (key, fallback) => {
    const s = (ctx.systems ?? []).find((x) => x.seeded_from === key);
    return s ? ctx.openRecord('system', s.id) : ctx.goto(fallback);
  };
  const GO = {
    clear: () => ctx.goto('admin', { tab: 'about' }),
    behaviors: () => ctx.goto('clarity'),
    source: () => window.dispatchEvent(new CustomEvent('cp-source')),
    gather: () => system('culture_gather', 'cadence'),
    refine: () => system('culture_refine', 'cadence'),
    launch: () => system('culture_launch', 'cadence'),
    survey: () => window.location.assign(surveyHref),
    howto: () => openHowto(),
    practice: () => (facts?.behavior ? ctx.openBehavior(facts.behavior) : ctx.goto('cadence')),
    cadence: () => ctx.goto('cadence'),
    recognize: () => window.dispatchEvent(new CustomEvent('cp-recognize', { detail: {} }))
  };
  const dismiss = (key) => dismissNotice(key).catch((e) => toast(e.message));
  return {
    facts, tip, claimed, survey, surveyHref, links, go: GO, system,
    // No Miles button when Miles is off or has nothing left to use.
    miles: !!usage && usage.enabled !== false && Number(usage.allowance) - Number(usage.spent) > 0,
    dismissTip: () => {
      setFacts({ ...facts, dismissed: { ...facts.dismissed, [tip.id]: new Date().toISOString() } });
      dismiss(`tip:${tip.id}:${org.id}`);
    },
    turnOff: () => { setFacts({ ...facts, off: true }); dismiss(`tipsoff:${org.id}`); },
    closeGuide: () => { setFacts({ ...facts, guide: false }); dismiss(`trialguide:${org.id}`); }
  };
}

export default function TipBar({ ctx, tips }) {
  const { tip, facts, go, miles } = tips;
  if (!tip) return null;
  const plain = { label: tip.plain.label, onAction: go[tip.plain.go] };
  const useMiles = miles && tip.miles && ctx.openMilesAsk;
  // The guide carries "Turn off trial tips"; without it the bar does.
  const guide = facts.role === 'champion' && facts.guide;
  return (
    <Reminder plain tag="Next step" title={tip.title} note={tip.text}
      miles={!!useMiles}
      action={useMiles ? tip.miles.label : plain.label}
      onAction={useMiles ? () => ctx.openMilesAsk(tip.miles.ask) : plain.onAction}
      second={[useMiles && plain, tip.second && { label: tip.second.label, onAction: go[tip.second.go] }].filter(Boolean)}
      links={[tip.third && { label: tip.third.label, onAction: go[tip.third.go] }, !guide && { label: 'Turn off trial tips', onAction: tips.turnOff }].filter(Boolean)}
      dismissLabel={dismissLabel(tip.id)} onDismiss={tips.dismissTip} />
  );
}
