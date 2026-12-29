// The Team Culture Check (original, PACT): its quadrants, texts and scoring. No screens here, so it can be tested.
// The screens are in team.js; cultureSurvey.js shares the matrix quadrants and focus areas.
import { SECS, SEC_ORDER, BLOCK_ORDER, BLOCKS, QS, qIndex } from './questions.js';

/* ─── QUADRANTS (Heart horizontal, Head vertical) ─────────────── */
export var QUAD = {
  'Elite':{ tag:'High performance for the right reasons',
    fill:'#278ED1', light:'#DCEBF6', ink:'#175A87',
    bullets:['You are in a strong position; the primary risk now is drift and complacency.',
      'Growth is creating new complexity the current system was not fully built for.',
      'Key-person dependency is quietly re-emerging as you scale.',
      'Succession and leadership development are not as systematic as they should be.',
      'The culture and discipline that work today may not survive the next stage of growth.'],
    bulletsSustain:['You have built something genuinely strong; the work now is compounding and protecting it.',
      'Drift and complacency are the primary risks at this stage.',
      'The culture and systems that work today need deliberate architecture to survive the next scale.',
      'Succession is unclear; the business may be more dependent on you than it appears from the outside.',
      'Your best people are ready for more responsibility; the structure to support that needs constant reinforcement.'] },
  'Soulful':{ tag:'Great intention, poor follow-through',
    fill:'#4E9055', light:'#E2F0E3', ink:'#5E4E38',
    bullets:['Your team is loyal and genuinely committed to the mission; but results are inconsistent.',
      'Things fall through the cracks even though everyone cares and tries hard.',
      'Ambitious plans seem to reset every quarter; execution is the persistent gap.',
      'Meetings happen but accountability is fuzzy; it\'s not certain who owns the outcome.',
      'Heroic individual effort is producing results; the system is not scaling them.',
      'You are still the person everyone comes to when something important needs deciding.'] },
  'Mercenary':{ tag:'Efficient, but brittle',
    fill:'#8A7355', light:'#ECE2D6', ink:'#5E4E38',
    bullets:['Things get done and the numbers are solid; but the energy is quietly draining.',
      'Your best people perform well but do not seem deeply committed; they stay for the compensation.',
      'Culture feels transactional; you sense people might leave for a better offer.',
      'Decisions are made by whoever is loudest; not by shared values or principles.',
      'Something is missing from the mission; even you are not fully sure what it is beyond profit.',
      'When you slow down the pace, so does everyone else.'] },
  'Decline':{ tag:'Losing people and results',
    fill:'#FFF7F7', light:'#FFF7F7', ink:'#5E4E38', pale:true,   // light red
    bullets:['You are working hard but the business does not gain real traction quarter over quarter.',
      'Priorities shift week to week; what was urgent last week is forgotten this week.',
      'Good people leave and you are not always sure why; the culture is not holding them.',
      'You are the answer to most important questions; the business slows when you step back.',
      'The strategy is clear to you but is not consistently understood or lived by the team.',
      'The same problems keep coming back; nothing stays fixed at the root.'] }
};
export var STALL = { tag:'Partly working, not compounding',
  bullets:['Things are partially working but not scaling; effort is high and results are inconsistent.',
    'It is hard to know whether culture or operations is the bigger priority; both feel like they need attention.',
    'Initiatives start strong and lose momentum; it is not always clear what stopped them.',
    'The team is capable but not fully aligned on what winning looks like.',
    'You have tried several approaches to improving results; gains have been real but not sustained.',
    'The business feels like it is always one or two decisions away from breaking through; but the breakthrough keeps not happening.'] };

/* ─── FOCUS AREAS (was "tracks"): all six kept ─────────────────────── */
export var FOCUS = {
  Rebuild:{ color:'#8C8472', tagline:'Build the people foundation before building execution.',
    why:'Your scores show gaps in both cultural foundation and operating discipline. Installing execution tools without a values foundation first creates a team that executes in the wrong direction. Build the foundation so every tool that follows compounds toward something worth building.',
    first90:['Establish shared language and buy-in with key leaders','Run a values/behaviors and mission working session','Evaluate every leadership seat for Clarity, Commitment, and Capacity','Set the first quarterly priorities with single owners','Launch the first Leadership Team Meeting with a scorecard and issues list'] },
  Execute:{ color:'#4E9055', tagline:'Your culture is the strength. Build execution to match it.',
    why:'Your People-First score shows a strong cultural foundation. Your team believes in the mission and each other. What is missing is the operating structure that turns that belief into consistent, compounding results. Good intentions without a system produce heroic effort without predictable outcomes.',
    first90:['Define one owner for priority leadership outcomes','Build an initial scorecard','Open an issues list and run the first root-cause session','Set the first quarterly priorities; refresh them at day 90','Launch the weekly Leadership Team Meeting'] },
  Culture:{ color:'#8A7355', tagline:'Strengthen the people foundation before adding execution.',
    why:'Your execution discipline is strong; things get done. The gap is foundation. Without a genuine values and reinforced behaviors underneath the execution, the best people eventually leave and performance depends on control rather than commitment.',
    first90:['Run a values workshop with the leadership team; settle on two to six lived values with supporting high-performance behaviors','Re-evaluate every leadership seat against the new values','Add the people-first values check-in ritual as a standing item in Leadership Team Meetings','Start weekly one-to-ones that pair care with challenge covering all PACT elements'] },
  Balance:{ color:'#6B5B95', tagline:'Build clarity in both dimensions together.',
    why:'Your scores sit in the middle on both heart and head; neither clearly strong nor clearly weak. This is often the most complex starting position because everything is partially working. Build both in parallel, starting with the accountability structure that reveals what is actually happening.',
    first90:['Install single-owner accountability for priority leadership outcomes','Tune your scorecard to see what is actually working','Prioritize your two or three lowest-scoring PACT items on your issues list','Renew weekly Leadership Team Meetings and one-to-ones'] },
  Accelerate:{ color:'#278ED1', tagline:'Heart and Head are solid. Build on the strength.',
    why:'Your scores show healthy performance in both heart and head. The focus is on compounding what is working and addressing the specific gaps your lowest items reveal, before growth outruns the system.',
    first90:['Run a full quarterly strategy refresh with the leadership team','Review every leadership seat for Clarity, Commitment, and Capacity aligned with Themes','Prioritize your two or three lowest-scoring PACT items on your issues list to solve root-causes','Build a strong COO to manage day-to-day operations without you','Delegate outcomes to others to build their capabilities and your capacity using RACI decision rights models'] },
  Sustain:{ color:'#175A87', tagline:'Scale what is working and architect the next phase.',
    why:'Your scores show strength in both dimensions. The risk at your stage is drift and key-person dependency as you grow. The work is making sure the culture and systems that work at your current size survive the next phase of growth and your eventual transition.',
    first90:['Audit your calendar; separate what only you can do from what should be delegated','Delegate outcomes to others to build their capabilities and your capacity using RACI decision rights models','Run a full quarterly strategy refresh with the leadership team','Identify your likely second-in-command and begin a development/transition plan','Design how culture and discipline will survive the next stage of growth'] }
};

var ADVICE = {
  p:'Your lowest area is People-First. The heart of the organization is not yet carrying the weight. Name two to six values you actually want lived and the behaviors that demonstrate them, tell the story of why the mission matters, and make both visible in how you hire, recognize, and correct.',
  a:'Your lowest area is Accountability. Intent is not yet turning into results. Give every priority one named owner, install a weekly scorecard and a leadership team meeting, and keep a shared issues list until root causes are resolved.',
  c:'Your lowest area is Coaching, the place where heart meets head. Start a consistent weekly one-to-one with each direct report that pairs care with challenge: listen first, understand what works and what needs attention, agree to the right resources, training, support, and tools to reach the next step. Check that every seat has the right person with a growth plan.',
  t:'Your lowest area is Transparency. Make feedback normal in every direction. Share what you like and don\'t like personally using specific examples. Decide on corrective actions with their reasoning. Review mistakes for root cause rather than blame, and let people see what is happening across the business.'
};

/* ─── SCORING ──────────────────────────────────────────────────── */
function r1(x){ return +(+x).toFixed(1); }
export function avg(arr){ return arr.length ? r1(arr.reduce(function(a,b){return a+b;},0)/arr.length) : 0; }
export function band(v){ return v<2.6?'thin':v<3.9?'building':'strong'; }
export var BAND_COLOR = { thin:'#B3702B', building:'#A1742C', strong:'#4E9055' };

/* derive(): quadrant, focus area, lowest sections.
   Heart = People-First items + the Coaching Care items flagged h (C1 to C4); Head = the rest.
   p/a/c/t are the four section means (still reported and charted). */
function blocksOf(answers){
  var by={}; BLOCK_ORDER.forEach(function(k){ by[k]=[]; });
  QS.forEach(function(q,i){ var v=answers[i]; if(v>0) by[q.blk].push(v); });
  var o={}; BLOCK_ORDER.forEach(function(k){ o[k]=by[k].length?r1(mean(by[k])):0; });
  return o;
}
function derive(heart,head,p,a,c,t,answers,n){
  heart=r1(heart); head=r1(head);
  var vals=answers.filter(function(v){return v>0;}), overall=vals.length?r1(vals.reduce(function(x,y){return x+y;},0)/vals.length):0, quadrant;
  if(heart>=3.5 && head>=3.5) quadrant='Elite';
  else if(heart>=3.5) quadrant='Soulful';
  else if(head>=3.5) quadrant='Mercenary';
  else quadrant='Decline';
  var zone = (quadrant==='Decline' && heart>=2.0 && head>=2.0) ? 'Stalled' : null;   // Decline with both scores 2.0 to 3.49 is shown as 'Stalled'
  var focus = zone ? 'Balance' : quadrant==='Decline' ? 'Rebuild' : quadrant==='Soulful' ? 'Execute'
            : quadrant==='Mercenary' ? 'Culture' : (overall>=4.2 ? 'Sustain' : 'Accelerate');
  var sv={p:p,a:a,c:c,t:t};
  var lowest = SEC_ORDER.map(function(k){ return {k:k,v:r1(sv[k])}; }).sort(function(x,y){return x.v-y.v;}).slice(0,2);
  return { p:r1(p), a:r1(a), c:r1(c), t:r1(t), heart:heart, head:head, overall:overall, blocks:blocksOf(answers),
           quadrant:quadrant, zone:zone, focus:focus, lowest:lowest, answers:answers, n:n||1 };
}
export function mean(list){ return list.length ? list.reduce(function(x,y){return x+y;},0)/list.length : 0; }
function score(answers){
  var by={p:[],a:[],c:[],t:[]}, hh=[], hd=[];
  QS.forEach(function(q,i){ var v=answers[i]; if(!v) return; by[q.s].push(v); (q.s==='p'||q.h?hh:hd).push(v); });
  return derive(mean(hh),mean(hd),mean(by.p),mean(by.a),mean(by.c),mean(by.t),answers.slice(),1);
}
/* aggregate(): team result from an array of stored entries */
function aggregate(entries){
  var n=entries.length; if(!n) return null;
  var em=function(f){ return entries.reduce(function(s,e){return s+f(e);},0)/n; };
  var avgAns=QS.map(function(_,i){ return em(function(e){return e.r.answers[i]||0;}); });
  var agg=derive(em(function(e){return e.r.heart;}),em(function(e){return e.r.head;}),em(function(e){return e.r.p;}),em(function(e){return e.r.a;}),em(function(e){return e.r.c;}),em(function(e){return e.r.t;}),avgAns.map(r1),n);
  var sd=function(vals){ var m=vals.reduce(function(a,b){return a+b;},0)/vals.length; return Math.sqrt(vals.reduce(function(s,v){return s+(v-m)*(v-m);},0)/vals.length); };
  agg.range={}; SEC_ORDER.forEach(function(k){ var v=entries.map(function(e){return e.r[k];}); agg.range[k]=[Math.min.apply(null,v),Math.max.apply(null,v)]; });
  agg.qstats=QS.map(function(_,i){ var v=entries.map(function(e){return e.r.answers[i]||0;}).filter(Boolean); return {avg:v.length?r1(v.reduce(function(a,b){return a+b;},0)/v.length):0, sd:v.length?sd(v):0, min:Math.min.apply(null,v), max:Math.max.apply(null,v)}; });
  agg.points=entries.map(function(e){ return {heart:e.r.heart,head:e.r.head}; });
  var mm=function(v){ return [Math.min.apply(null,v),Math.max.apply(null,v)]; };
  agg.hhRange={heart:mm(entries.map(function(e){return e.r.heart;})),head:mm(entries.map(function(e){return e.r.head;}))};
  agg.blockRange={}; BLOCK_ORDER.forEach(function(k){ agg.blockRange[k]=mm(entries.map(function(e){return (e.r.blocks||{})[k]||0;})); });
  return agg;
}

/* What the two scores say together, in both surveys. Scores have one decimal, so the gap between them is rounded to
   one too. wide: what each survey says when one side is well ahead and the other is short of 3.5. */
export function gapSentence(heart, head, wide) {
  var gap = +Math.abs(heart - head).toFixed(1), h = heart >= 3.5, d = head >= 3.5;
  if (gap > 0.4) {
    if (h && d) return 'Both are strong, with ' + (heart > head ? 'Heart' : 'Head') + ' ahead.';
    return heart > head ? wide.heart : wide.head;
  }
  if (h && d) return 'Heart and head are both strong, so the work is to protect and compound that.';
  if (h) return 'Heart is strong and Head is just short of it, so the work is follow-through.';
  if (d) return 'Head is strong and Heart is just short of it, so the work is the foundation under the results.';
  return 'Neither heart nor head is yet strong, so the opportunity is to build both together.';
}

/* ─── SUMMARY ──────────────────────────────────────────────────── */
function localSummary(r){
  var q=QUAD[r.quadrant], team=r.n>1;
  var who = team ? 'Across '+r.n+' responses, your team' : 'Your team';
  var label = r.zone ? 'the Stalled zone of Decline' : r.quadrant;
  var low=r.lowest;
  var gapTxt = gapSentence(r.heart, r.head, { heart:'The heart is ahead of the head: people care, and the discipline to turn that into results is the gap.',
    head:'The head is ahead of the heart: results are being delivered, but the foundation under them is thin.' });
  var s={
    opening: who+' sits in '+label+': '+(r.zone?STALL.tag:q.tag).toLowerCase()+'. Heart scores '+r.heart.toFixed(1)+' and Head scores '+r.head.toFixed(1)+' out of 5. '+gapTxt,
    pact_analysis: 'Your two lowest sections are '+SECS[low[0].k].letter+' ('+SECS[low[0].k].name+') at '+low[0].v.toFixed(1)+' and '+SECS[low[1].k].letter+' ('+SECS[low[1].k].name+') at '+low[1].v.toFixed(1)+'. '+
      ({p:'A lower People-First score means values and purpose are not yet intrinsic enough to steer real decisions, so effort and loyalty are harder to sustain. ',
        a:'A lower Accountability score means priorities and ownership are not yet turning good intent into results you can rely on. ',
        c:'A lower Coaching score means care and challenge are not yet showing up in regular one-to-one conversations, which is where heart meets head. ',
        t:'A lower Transparency score means feedback and information are not moving freely, so problems surface late or not at all. '})[low[0].k]+
      'Overall PACT is '+r.overall.toFixed(1)+'.',
    symptoms:(r.zone?STALL.bullets:(r.quadrant==='Elite'&&r.focus==='Sustain'?q.bulletsSustain:q.bullets)).slice(),
    focus:'Your focus area is '+r.focus+': '+FOCUS[r.focus].tagline+' '+'In the first 14 days, '+FOCUS[r.focus].first90[0].charAt(0).toLowerCase()+FOCUS[r.focus].first90[0].slice(1)+', and talk through your lowest-rated items together.'
  };
  return s;
}
function withTeamNote(s,r,extra){
  if(r.n>1){ var g=extra&&extra.spread||[]; s.team_note = g.length ? 'Your team sees '+g.slice(0,3).join(', ')+' most differently. The spread between responses is worth a conversation before you act on the averages.' : 'Responses are fairly consistent across your team, so the averages are a reliable read of where you stand.'; }
  return s;
}
function getSummary(r, extra){ return Promise.resolve(withTeamNote(localSummary(r),r,extra)); }

/* What the screens in team.js need to know about this survey. */
export const TEAM_SURVEY = {
  kind: 'team', QS, qIndex, draftKey: 'hlg_tc_draft_v4',
  sub: 'Find out where your team stands on heart and head, and where to focus next so you get high performance for the right reasons.',
  lede: 'Most teams trade between heart and head. Strong teams build both. <strong>Heart</strong> is how it feels to be on this team: People First = Connecting, Belonging, and Coaching Care. <strong>Head</strong> is how the team gets things done: Coaching Challenge, Accountability, and Transparency.',
  QUAD, STALL, FOCUS, ADVICE, score, aggregate, summary: localSummary, withTeamNote,
  isHeart: function (q) { return q.s === 'p' || !!q.h; },
  /* the color and short name of a question's section, and the sections in the order they're asked */
  groupOf: function (q) { return q.s; },
  dim: function (k) { return SECS[k]; },
  order: SEC_ORDER,
  dimLabel: function (k) { return SECS[k].letter + ' · ' + SECS[k].name; },
  chipLabel: function (k) { return SECS[k].letter; },
  deltaLabel: function (k) { return SECS[k].letter + ' · ' + SECS[k].name.split(' ')[0]; },
  exportSummary: [['Heart (P1-P8, C1-C4)', function (e) { return e.r.heart; }], ['Head (C5-C8, A, T)', function (e) { return e.r.head; }]]
    .concat(SEC_ORDER.map(function (k) { return [SECS[k].letter + ' ' + SECS[k].name, function (e) { return e.r[k]; }]; })),
  exportColumns: [['Heart (P1-P8, C1-C4)', function (r) { return r.heart; }], ['Head (C5-C8, A, T)', function (r) { return r.head; }]]
    .concat(['p', 'a', 'c', 't'].map(function (k) { return [SECS[k].letter, function (r) { return r[k]; }]; }))
    .concat(BLOCK_ORDER.map(function (k) { return [BLOCKS[k].name, function (r) { return (r.blocks || {})[k] || ''; }]; }))
};
