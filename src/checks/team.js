// The Team Culture Check (PACT): take it yourself, or run it for a team.
// Ported from the website's plugin; the questions, scoring and result pages are unchanged. What differs is where
// answers are kept (see the 2027-01-06 migration) and that one account works here and in the portal.
import { supabase, rpc } from './client.js';
import { auth, authPanel, choosePassword, el, esc, invitePanel, modal, sheet, PORTAL, SITE } from './core.js';
import { SECS, SEC_ORDER, COMMENT_MAX, BLOCKS, BLOCK_ORDER, QS, qIndex } from './questions.js';

export function start(root) {
  /* ─── QUADRANTS (PDF: Heart vertical, Head horizontal) ─────────────── */
  var QUAD = {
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
  var STALL = { tag:'Partly working, not compounding',
    bullets:['Things are partially working but not scaling; effort is high and results are inconsistent.',
      'It is hard to know whether culture or operations is the bigger priority; both feel like they need attention.',
      'Initiatives start strong and lose momentum; it is not always clear what stopped them.',
      'The team is capable but not fully aligned on what winning looks like.',
      'You have tried several approaches to improving results; gains have been real but not sustained.',
      'The business feels like it is always one or two decisions away from breaking through; but the breakthrough keeps not happening.'] };

  /* ─── FOCUS AREAS (was "tracks"): all six kept ─────────────────────── */
  var FOCUS = {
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
    c:'Your lowest area is Coaching, the place where heart meets head. Start a consistent weekly one-to-one with each direct report that pairs care with challenge: listen first, understand what works and what needs attention, agree to the right resources, training, support and tools to reach the next step. Check that every seat has the right person with a growth plan.',
    t:'Your lowest area is Transparency. Make feedback normal in every direction. Share what you like and don\'t like personally using specific examples. Decide on corrective actions with their reasoning. Review mistakes for root cause rather than blame, and let people see what is happening across the business.'
  };

  /* ─── SCORING ──────────────────────────────────────────────────── */
  function r1(x){ return +(+x).toFixed(1); }
  function avg(arr){ return arr.length ? r1(arr.reduce(function(a,b){return a+b;},0)/arr.length) : 0; }
  function band(v){ return v<2.6?'thin':v<3.9?'building':'strong'; }
  var BAND_COLOR = { thin:'#B3702B', building:'#A1742C', strong:'#4E9055' };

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
  function mean(list){ return list.length ? list.reduce(function(x,y){return x+y;},0)/list.length : 0; }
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

  /* ─── SUMMARY ──────────────────────────────────────────────────── */
  function localSummary(r){
    var q=QUAD[r.quadrant], team=r.n>1;
    var who = team ? 'Across '+r.n+' responses, your team' : 'Your team';
    var label = r.zone ? 'the Stalled zone of Decline' : r.quadrant;
    var low=r.lowest;
    var gapTxt = r.heart-r.head>0.4 ? 'The heart is ahead of the head: people care, and the discipline to turn that into results is the gap.'
      : r.head-r.heart>0.4 ? 'The head is ahead of the heart: results are being delivered, but the foundation under them is thin.'
      : (r.heart>=3.5 ? 'Heart and head are both strong, so the work is to protect and compound that.' : 'Neither heart nor head is yet strong, so the opportunity is to build both together.');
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

  /* ─── HELPERS ──────────────────────────────────────────────────── */
  function nc(c){ return String(c||'').trim().toLowerCase().replace(/[^a-z0-9_]+/g,'-').replace(/^-+|-+$/g,''); }
  function pageUrl(){ return window.location.origin+'/checks'; }
  function fmtDate(ts){ try{ return new Date(ts).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}); }catch(e){ return ''; } }
  function qsParam(k){ try{ return new URLSearchParams(window.location.search).get(k)||''; }catch(e){ return ''; } }

  /* ─── API ──────────────────────────────────────────────────────────
     Your own results are rows only you can read. A team's answers come only from functions that hold them back until
     3 people have answered. */
  var entryOf=function(x){ return { r:score(x.answers), comment:x.comment||'', checkin:x.checkin||'' }; };
  var codeRow=function(s){ return Object.assign({},s,{count:s.responses}); };
  var API = {
    current:function(){ return auth.current(); },
    saveResult:function(en){ return supabase.from('check_results').insert({answers:en.r.answers,comment:en.comment||''}).then(function(x){ if(x.error) throw new Error('Your result could not be saved. Try again.'); }); },
    deleteResult:function(id){ return supabase.from('check_results').delete().eq('id',id).then(function(x){ if(x.error) throw new Error(x.error.message); }); },
    loadResults:function(){ if(!auth.current()) return Promise.resolve([]); return supabase.from('check_results').select('*').order('taken_at',{ascending:false}).then(function(x){ if(x.error) throw new Error(x.error.message); return x.data.map(function(d){ return Object.assign(entryOf(d),{id:d.id,ts:d.taken_at}); }); }); },
    listCodes:function(){ return rpc('my_checks').then(function(l){ return l.map(codeRow); }); },
    addCode:function(label,code,base,team){ return rpc('check_create',{p_label:label,p_code:code,p_base:base?base.r.answers:null,p_team:team||null}).then(function(s){ return s.code; }); },
    removeCode:function(code){ return rpc('check_remove',{p_code:code}); },
    share:function(code,team){ return rpc('check_share',{p_code:code,p_team:team||null}); },
    full:function(code){ return rpc('check_full',{p_code:code}); },
    codeInfo:function(code){ return rpc('check_info',{p_code:nc(code)}).then(function(i){ if(!i) throw new Error('That survey code was not found. Check it with your team leader.'); return {code:i.code,label:i.label,leaderFirst:i.leader,closed:i.closed,orgName:i.orgName}; }); },
    submit:function(code,en,token){ return rpc('check_submit',{p_code:code,p_answers:en.r.answers,p_comment:en.comment,p_checkin:en.checkin,p_token:token||null}); },
    submitLeader:function(code,en){ return rpc('check_lead_answers',{p_code:code,p_answers:en.r.answers}); },
    teams:function(){ var o=auth.current()&&auth.current().org; if(!o||['leader','admin','champion','owner'].indexOf(o.role)<0) return Promise.resolve([]); return supabase.from('teams').select('id, name').eq('org_id',o.id).eq('archived',false).order('name').then(function(x){ return x.data||[]; }); }
  };

  /* ─── STATE ────────────────────────────────────────────────────── */
  var DRAFT_KEY='hlg_tc_draft_v4';
  function blank(){ return new Array(QS.length).fill(0); }
  function loadDraft(){ try{ var d=JSON.parse(sessionStorage.getItem(DRAFT_KEY)); if(d&&d.answers&&d.answers.length===QS.length) return d; }catch(e){} return {answers:blank(),comment:'',code:'',label:'',checkin:'',asLeader:false,leaderFirst:''}; }
  function saveDraft(){ try{ sessionStorage.setItem(DRAFT_KEY,JSON.stringify({answers:S.answers,comment:S.comment,code:S.code,label:S.label,checkin:S.checkin,asLeader:S.asLeader,leaderFirst:S.leaderFirst})); }catch(e){} }
  var D=loadDraft();
  var S = { screen:'intro', idx:0, answers:D.answers, comment:D.comment||'', code:D.code, label:D.label, checkin:D.checkin||'', asLeader:!!D.asLeader, leaderFirst:D.leaderFirst||'', codeClosed:false, codeError:'',
            entry:null, submitError:'', inviteToken:'', shareCode:'', newTeam:'', orgName:'', authMode:'create', showSignIn:false, viewRow:null, rows:null,
            adminCode:null, adminCodes:null, adminFull:null, confirmDel:null };
  var MIN_TEAM = 3;     // a team result appears once this many team members have responded
  var CHECKINS = [['none','None'],['1','1'],['2-3','2 to 3'],['4+','4 or more']];
  function startLeader(code,label,first){ S.code=code; S.label=label; S.leaderFirst=first||''; S.asLeader=true; S.answers=blank(); S.comment=''; S.checkin=''; S.idx=0; S.entry=null; saveDraft(); go('survey'); }
  function resetSurvey(keepCode){
    S.answers=blank(); S.comment=''; S.checkin=''; S.asLeader=false; S.idx=0; S.entry=null;
    if(!keepCode){ S.code=''; S.label=''; S.codeClosed=false; S.codeError=''; }
    saveDraft();
  }

  /* ─── MATRIX (Heart vertical, Head horizontal) ─────────────────── */
  function wrap(text,max){ var words=text.split(' '),lines=[],cur=''; words.forEach(function(w){ if((cur+' '+w).trim().length>max&&cur){ lines.push(cur); cur=w; } else cur=(cur+' '+w).trim(); }); if(cur) lines.push(cur); return lines; }
  function matrixSVG(points, avgPt, activeQuad, zoneOn, youPt, earlier){
    var W=420,H=330,L=64,R=14,T=14,B=64, pw=W-L-R, ph=H-T-B;
    function X(v){ return L+((Math.max(1,v)-1)/4)*pw; }
    function Y(v){ return T+(1-(Math.max(1,v)-1)/4)*ph; }
    var tx=X(3.5), ty=Y(3.5);
    var cells=[
      {x:L,y:T,w:tx-L,h:ty-T,name:'Soulful',sub:'Great intention, poor follow-through'},
      {x:tx,y:T,w:W-R-tx,h:ty-T,name:'Elite',sub:'High performance for the right reasons'},
      {x:L,y:ty,w:tx-L,h:H-B-ty,name:'Decline',sub:'Losing people and results'},
      {x:tx,y:ty,w:W-R-tx,h:H-B-ty,name:'Mercenary',sub:'Efficient, but brittle'}];
    var s='<svg class="matrix" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="PACT matrix: Heart (Connecting, Belonging, Coaching Care) vertical, Head (Coaching Challenge, Accountability, Transparency) horizontal">';
    cells.forEach(function(c){
      var q=QUAD[c.name], on=(c.name===activeQuad);
      s+='<rect x="'+c.x+'" y="'+c.y+'" width="'+c.w+'" height="'+c.h+'" rx="8" fill="'+(on?q.fill:q.light)+'" stroke="'+(q.pale?'#EBD3D3':'#fff')+'" stroke-width="'+(q.pale?1.5:3)+'"/>';
      var cx=c.x+14, cy=c.y+26;
      s+='<text x="'+cx+'" y="'+cy+'" font-size="14" font-weight="800" fill="'+(on&&!q.pale?'#fff':q.ink)+'">'+(c.label||c.name)+'</text>';
      wrap(c.sub,Math.floor((c.w-24)/5.1)).forEach(function(line,li){ s+='<text x="'+cx+'" y="'+(cy+16+li*12)+'" font-size="9.5" fill="'+(on&&!q.pale?'#fff':'#5B6570')+'">'+line+'</text>'; });
    });
    s+='<rect x="'+X(2)+'" y="'+ty+'" width="'+(tx-X(2))+'" height="'+(Y(2)-ty)+'" rx="5" fill="rgba(180,150,60,'+(zoneOn?'.22':'.07')+')" stroke="rgba(160,120,30,'+(zoneOn?'.6':'.3')+')" stroke-width="1.2" stroke-dasharray="4,3"/>';
    s+='<text x="'+((X(2)+tx)/2)+'" y="'+(Y(2)-8)+'" text-anchor="middle" font-size="10" font-style="italic" font-weight="700" fill="'+(zoneOn?'#785514':'#B4AA8C')+'">Stalled</text>';
    s+='<text x="'+(L+pw/2)+'" y="'+(H-30)+'" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="#3E99D2">HEAD: CHALLENGE · ACCOUNTABILITY · TRANSPARENCY →</text>';
    s+='<text transform="rotate(-90,16,'+(T+ph/2)+')" x="16" y="'+(T+ph/2)+'" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="#4E9055">HEART: PEOPLE-FIRST · CARE →</text>';
    [1,3.5,5].forEach(function(v){ s+='<text x="'+X(v)+'" y="'+(H-B+14)+'" text-anchor="middle" font-size="9" fill="#9AA3AB">'+v+'</text><text x="'+(L-6)+'" y="'+(Y(v)+3)+'" text-anchor="end" font-size="9" fill="#9AA3AB">'+v+'</text>'; });
    (earlier||[]).forEach(function(pt){ s+='<circle cx="'+X(pt.head)+'" cy="'+Y(pt.heart)+'" r="6.5" fill="#fff" fill-opacity=".9" stroke="#A1742C" stroke-width="2"><title>'+esc(pt.label||'Earlier average')+'</title></circle>'; });
    points.forEach(function(pt){ s+='<circle cx="'+X(pt.head)+'" cy="'+Y(pt.heart)+'" r="4.5" fill="#A1742C" fill-opacity=".5" stroke="#fff" stroke-width="1.5"/>'; });
    if(avgPt){ var cx=X(avgPt.head), cy=Y(avgPt.heart);
      s+='<circle cx="'+cx+'" cy="'+cy+'" r="13" fill="#D5AF66" fill-opacity=".35"/><circle cx="'+cx+'" cy="'+cy+'" r="7" fill="#A1742C" stroke="#fff" stroke-width="2.5"/>'; }
    if(youPt){ var yx=X(youPt.head), yy=Y(youPt.heart);
      s+='<circle cx="'+yx+'" cy="'+yy+'" r="13" fill="#1B3A5C" fill-opacity=".18"/><circle cx="'+yx+'" cy="'+yy+'" r="7" fill="#1B3A5C" stroke="#fff" stroke-width="2.5"/>'; }
    return s+'</svg>';
  }

  /* Legend under a plot: items are [color, label]; color 'small' draws the small individual dot. */
  function legendHtml(items){ return '<div class="radar-legend">'+items.map(function(x){ return '<span><i class="lg-dot'+(x[0]==='small'?' sm':x[0]==='hollow'?' hollow':'')+'"'+((x[0]==='small'||x[0]==='hollow')?'':' style="background:'+x[0]+'"')+'></i>'+esc(x[1])+'</span>'; }).join('')+'</div>'; }
  function spreadBar(sd){ return '<span class="var-track"><i style="width:'+Math.min(100,Math.round(sd/1.6*100))+'%"></i></span>'+sd.toFixed(1); }

  /* ─── SHELL / ROUTER ───────────────────────────────────────────── */
  function shell(){
    root.innerHTML='';
    var u=auth.current(), bar=el('<nav class="hlg-bar" aria-label="Surveys"><div class="hlg-bar-l"><a class="hlg-app" href="'+PORTAL+'">'+(u&&u.org?'\u2190 '+esc(u.org.name)+' portal':'Culture Portal')+'</a><a class="hlg-app on" href="/checks" aria-current="page">Team Culture</a><a class="hlg-app" href="'+SITE.inspire+'">Inspirational Leadership</a><a class="hlg-app" href="'+SITE.maturity+'">Leadership Maturity</a></div><div class="hlg-bar-r">'+(u?'<span class="hlg-who">'+esc(u.name||u.email)+'</span><button class="hlg-link" id="hb_out">Sign out</button>':'<button class="hlg-link" id="hb_in">Sign in or create account</button>')+'</div></nav>');
    if(u) bar.querySelector('#hb_out').onclick=function(){ auth.logout(); };
    else bar.querySelector('#hb_in').onclick=function(){ modal('Sign in or create an account',function(b,close){ authPanel(b,{modes:['signin','create','reset'],mode:'signin',keep:S.screen==='results'?keepEntry:null,onDone:close}); }); };
    root.appendChild(bar);
    root.appendChild(el('<div class="hd"><div class="eyebrow">Horizon Line Group · HLBS</div><h1>Team Culture Check</h1><p>Find out where your team stands on heart and head, and where to focus next so you get high performance for the right reasons.</p></div>'));
    root.appendChild(el('<div class="horizon"></div>'));
    var body=el('<div class="body"></div>'); root.appendChild(body);
    root.appendChild(el('<div class="foot"><span>Horizon Line Group · Team Culture Check</span><span><a href="'+PORTAL+'">Culture Portal</a> · <a href="'+SITE.home+'">horizonlinegroup.com</a></span></div>'));
    return body;
  }
  function go(screen){ S.screen=screen; render(); }
  function render(){
    var body=shell(), sc=S.screen;
    if(sc==='intro') renderIntro(body);
    else if(sc==='survey') renderSurvey(body);
    else if(sc==='results') renderResults(body);
    else if(sc==='done') renderDone(body);
    else if(sc==='account') renderAccount(body);
    else if(sc==='report') renderSaved(body);
    else if(sc==='adminAuth') renderAdminAuth(body);
    else if(sc==='teamResults'){ renderTeamResults(body); }
    else if(sc==='loading') body.appendChild(el('<p class="hint">Loading\u2026</p>'));
    else if(sc==='password') choosePassword(body,S.link);
    else if(sc==='failed') renderFailed(body);
    root.querySelectorAll('.q-link').forEach(function(bn){ if(!bn.onclick) bn.onclick=function(e){ e.stopPropagation(); qPopup(+bn.getAttribute('data-q')); }; });   // any question named in a result opens
    try{ root.scrollIntoView({block:'start'}); }catch(e){}
  }
  function afterSignIn(){ S.rows=null; S.adminCodes=null; go('account'); }
  /* a result taken before there was an account, held for whoever confirms the email */
  function keepEntry(){ var en=S.entry; return en&&!en.leader?{answers:en.r.answers,comment:en.comment}:null; }
  function backBtn(label,fn){ var b=el('<button class="btn btn-ghost" style="margin-bottom:16px">← '+esc(label)+'</button>'); b.onclick=fn; return b; }

  /* PACT matrix mark: Heart up, Head across; the four quadrant colors with the Elite dot. */
  function matrixLogo(){
    return '<svg class="mx-logo" viewBox="-14 0 98 90" role="img" aria-label="PACT matrix"><rect x="10" y="4" width="32" height="32" rx="3" fill="'+QUAD['Soulful'].light+'"/><rect x="44" y="4" width="32" height="32" rx="3" fill="'+QUAD['Elite'].fill+'"/><rect x="10" y="38" width="32" height="32" rx="3" fill="'+QUAD['Decline'].light+'" stroke="#EBD3D3"/><rect x="44" y="38" width="32" height="32" rx="3" fill="'+QUAD['Mercenary'].light+'"/><circle cx="64" cy="22" r="6" fill="#fff" stroke="#175A87" stroke-width="2"/><text x="26" y="82" text-anchor="middle" font-size="7.5" font-weight="800" fill="#5B6570">HEAD →</text><text x="4" y="40" font-size="7.5" font-weight="800" fill="#5B6570" transform="rotate(-90 4 40)" text-anchor="middle">HEART →</text></svg>';
  }
  /* ─── INTRO ────────────────────────────────────────────────────── */
  function renderIntro(body){
    var started = S.answers.some(function(v){return v>0;});
    body.appendChild(el(matrixLogo()));
    body.appendChild(el('<p class="lede">Most teams trade between heart and head. PACT creates both. <strong>Heart</strong> is how it feels to be on this team: People First = Connecting, Belonging, and Coaching Care. <strong>Head</strong> is how the team gets things done: Coaching Challenge, Accountability, and Transparency.</p>'));
    var four='<div class="four">';
    ['Soulful','Elite','Decline','Mercenary'].forEach(function(n){ var q=QUAD[n], hi=n==='Elite';
      four+='<div class="qcell" style="background:'+(hi?q.fill:q.light)+';color:'+(hi?'#fff':q.ink)+(q.pale?';border:1px solid #EBD3D3':'')+'"><h4>'+n+'</h4><p style="'+(hi?'':'color:#5B6570')+'">'+q.tag+'</p></div>'; });
    body.appendChild(el(four+'</div>'));
    var row=el('<div class="meta" style="margin-top:0"><button class="btn btn-p" id="go">'+(started?'Continue your check':'Start your Check')+'</button><span>24 questions · rate each 1 to 5 · about 8 minutes · no sign-in needed</span></div>');
    row.querySelector('#go').onclick=function(){ var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; saveDraft(); go('survey'); };
    if(S.codeClosed) row.style.display='none';
    body.appendChild(row);
    if(S.codeError){ body.appendChild(el('<div class="callout" style="margin-top:14px"><b>That survey code was not found.</b> Check the link or code with your team leader. You can still take the check on your own.</div>')); }
    else if(S.code && S.codeClosed){
      body.appendChild(el('<div class="callout" style="margin-top:14px"><b>This survey code is closed.</b> Your team leader has stopped collecting responses for <b>'+esc(S.label||S.code)+'</b>, so a team survey cannot be started from it. Check with your team leader if you think this is a mistake.</div>'));
      var cr=el('<div class="closed-opts"><div class="closed-opt"><button class="btn btn-p" disabled>Start Team Survey</button><span>Not available: this code is closed.</span></div><div class="closed-opt"><button class="btn btn-p" id="sp">Start Personal Survey</button><span>Take the check on your own. You see your own results; nothing is added to the team.</span></div></div>');
      cr.querySelector('#sp').onclick=function(){ S.code=''; S.label=''; S.codeClosed=false; S.codeError=''; S.inviteToken=''; var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; saveDraft(); go('survey'); };
      body.appendChild(cr);
    }
    else if(S.code){ body.appendChild(el('<div class="callout" style="margin-top:14px">You are taking this for <b>'+esc(S.label||S.code)+'</b>. Your answers are added to the team result without your name.'+(S.orgName?' Combined scores also show in the '+esc(S.orgName)+' Culture Portal.':'')+'</div>')); }
    body.appendChild(el('<p class="axis-note" style="margin-top:14px">Score the team, not yourself alone. If you are the only person showing up this way, score it lower.</p>'));

    var acc=API.current();
    if(acc){
      var m=el('<div class="meta"><span>Signed in as '+esc(acc.email)+'.</span><button class="btn-link" id="myacct">Go to your account</button>'+'</div>');
      m.querySelector('#myacct').onclick=function(){ S.rows=null; go('account'); };
      body.appendChild(m);
    } else {
      var m2=el('<div class="meta"><span>Taken this before?</span><button class="btn-link" id="si">Sign in to see your saved results</button></div>');
      m2.querySelector('#si').onclick=function(){ S.showSignIn=!S.showSignIn; if(S.authMode==='create') S.authMode='signin'; render(); };
      body.appendChild(m2);
      if(S.showSignIn){
        var box=el('<div class="save-box authbox"></div>'), host=el('<div></div>'); box.appendChild(host);
        authPanel(host,{ modes:['signin','reset'], mode:'signin', onDone:function(){ afterSignIn(); } });
        body.appendChild(box);
      }
    }
    if(!acc){
      var t=el('<div class="meta team-link"><span>Running this for a team?</span><button class="btn-link" id="tl">Sign in to set up a team survey</button></div>');
      t.querySelector('#tl').onclick=function(){ go('adminAuth'); };
      body.appendChild(t);
    }
    /* survey code entry, always open, last on the page */
    var cb=el('<div class="lookup code-entry"><label for="k_code">Have a survey code for your team?</label><div class="lookup-row"><input type="text" id="k_code" placeholder="e.g. leadership-q1" autocomplete="off" value="'+esc(S.code)+'" /><button class="btn btn-p" id="k_go">Rate Team</button></div><div class="msg"></div></div>');
    var kin=cb.querySelector('#k_code'), kmsg=cb.querySelector('.msg');
    function useCode(){
      var c=kin.value.trim(); if(!c){ kmsg.innerHTML='<div class="err-msg">Enter the survey code from your team leader.</div>'; return; }
      kmsg.textContent='Checking…';
      API.codeInfo(c).then(function(info){
        S.code=info.code; S.label=info.label; S.leaderFirst=info.leaderFirst||''; S.orgName=info.orgName||''; S.asLeader=false; S.codeClosed=!!info.closed; S.codeError=''; saveDraft();
        if(info.closed){ render(); return; }
        var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; go('survey');
      }).catch(function(e){ kmsg.innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
    }
    cb.querySelector('#k_go').onclick=useCode; kin.onkeydown=function(e){ if(e.key==='Enter') useCode(); };
    body.appendChild(cb);
  }

  /* ─── SURVEY ───────────────────────────────────────────────────── */
  function renderSurvey(body){
    var q=QS[S.idx], sec=SECS[q.s], total=QS.length;
    var done=S.answers.filter(function(v){return v>0;}).length;
    var bar='';
    var seq=[]; QS.forEach(function(x){ if(seq.indexOf(x.s)<0) seq.push(x.s); });
    seq.forEach(function(k){ var idxs=[]; QS.forEach(function(x,i){ if(x.s===k) idxs.push(i); });
      var n=idxs.filter(function(i){return S.answers[i]>0;}).length;
      bar+='<div class="prog-seg" style="flex:'+idxs.length+' 1 0"><i style="width:'+Math.round(n/idxs.length*100)+'%;background:'+SECS[k].color+'"></i></div>'; });
    body.appendChild(el('<div class="prog-wrap"><div class="prog-top"><span>Question '+(S.idx+1)+' of '+total+(S.label?' · '+esc(S.label):'')+'</span><span>'+done+' answered</span></div><div class="prog-bar">'+bar+'</div></div>'));
    if(S.idx===0 && S.code && !S.asLeader) body.appendChild(el('<p class="hint" style="margin:10px 0 0">You are taking this for <b>'+esc(S.label||S.code)+'</b>. Your answers are added to the team result without your name.'+(S.orgName?' Combined scores also show in the '+esc(S.orgName)+' Culture Portal.':'')+'</p>'));
    body.appendChild(el('<p class="hint" style="margin:10px 0 0">'+(S.asLeader?'You are answering as the leader. For the Heart questions, pick the answer you think most of your team would choose. For the Head questions, pick the answer closest to how you see the team working. Choose 2 or 4 if you are between answers. Your answers never count toward the team result.':'Thinking about the last three months, pick the answer closest to your experience of our team. Choose 2 or 4 if you are between answers.')+'</p>'));
    body.appendChild(el('<div class="q-num">Question '+(S.idx+1)+'</div>'));
    body.appendChild(el('<div class="q-text">'+esc(q.t)+'</div>'));
    if(S.asLeader) body.appendChild(el('<p class="hint" style="margin:-4px 0 8px">'+((q.s==='p'||q.h)?'Pick the answer you think most of your team would choose.':'Pick the answer closest to how you see the team working.')+'</p>'));
    var row='<div class="scale-row" role="group" aria-label="Rating from 1 to 5">';
    for(var v=1;v<=5;v++){ var sel=S.answers[S.idx]===v;
      row+='<button class="sbtn'+(sel?' sel':'')+'" data-v="'+v+'" aria-pressed="'+sel+'" style="'+(sel?'background:'+sec.color+';border-color:'+sec.color:'')+'">'+v+'</button>'; }
    body.appendChild(el(row+'</div>'));
    body.appendChild(el('<div class="anchors"><div><b>1</b> '+esc(q.a1)+'</div><div><b>3</b> '+esc(q.a3)+'</div><div><b>5</b> '+esc(q.a5)+'</div></div>'));
    body.appendChild(el('<div class="hint">2 and 4 are the in-between points. Tip: press 1–5 on your keyboard.</div>'));

    if(S.idx===total-1){
      if(S.code && !S.asLeader){
        var ck=el('<div class="fg" style="margin-top:20px"><label>In the last month, how many one-to-ones did you have with '+esc(S.leaderFirst||'the team leader')+'? <span style="color:#9AA3AB;font-weight:400">(optional, not scored)</span></label><div class="checkin">'+CHECKINS.map(function(c){ return '<button type="button" class="chk'+(S.checkin===c[0]?' sel':'')+'" data-c="'+c[0]+'">'+c[1]+'</button>'; }).join('')+'</div></div>');
        ck.querySelectorAll('.chk').forEach(function(b){ b.onclick=function(){ S.checkin=(S.checkin===b.getAttribute('data-c'))?'':b.getAttribute('data-c'); saveDraft(); render(); }; });
        body.appendChild(ck);
      }
      var cb=el('<div class="fg" style="margin-top:20px"><label for="cm">Any final comments? <span style="color:#9AA3AB;font-weight:400">(optional, '+COMMENT_MAX+' characters)</span></label><textarea id="cm" maxlength="'+COMMENT_MAX+'" rows="4" placeholder="Anything you want '+(S.code?'your team leader':'to remember')+' to know about where your team stands?"></textarea><div class="count"><span id="cc">0</span> / '+COMMENT_MAX+'</div></div>');
      var ta=cb.querySelector('textarea'); ta.value=S.comment||''; cb.querySelector('#cc').textContent=ta.value.length;
      ta.oninput=function(){ S.comment=ta.value; cb.querySelector('#cc').textContent=ta.value.length; saveDraft(); };
      body.appendChild(cb);
    }

    var last=S.idx===total-1, allDone=S.answers.every(function(v){return v>0;});
    if(last&&S.code&&!S.asLeader) body.appendChild(el('<p class="hint" style="margin:14px 0 0">'+esc(S.leaderFirst||'Your team leader')+' sees answers only once 3 people respond, without names. Your comment is shown word for word. You can go back to change any answer.</p>'));
    var nav=el('<div class="q-nav"><button class="btn btn-ghost" id="prev">'+(S.idx===0?'Back':'Previous')+'</button><button class="btn btn-p" id="next" '+(S.answers[S.idx]?'':'disabled')+'>'+(last?(S.code&&!S.asLeader?'Submit feedback':'See my results'):'Next')+'</button></div>');
    body.appendChild(nav);
    function choose(v){
      var at=S.idx; S.answers[at]=v; saveDraft();
      if(!last){ setTimeout(function(){ if(S.screen==='survey'&&S.idx===at){ S.idx++; render(); } },220); }
      render();
    }
    body.querySelectorAll('.sbtn').forEach(function(b){ b.onclick=function(){ choose(+b.getAttribute('data-v')); }; });
    nav.querySelector('#prev').onclick=function(){ if(S.idx===0){ go('intro'); } else { S.idx--; render(); } };
    nav.querySelector('#next').onclick=function(){
      if(!last){ S.idx++; render(); return; }
      if(!allDone){ S.idx=S.answers.findIndex(function(v){return !v;}); render(); return; }
      submit();
    };
  }
  document.addEventListener('keydown',function(e){
    if(S.screen!=='survey'||(e.target&&/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if(!root.offsetParent) return;
    if(e.key>='1'&&e.key<='5'){ var b=root.querySelector('.sbtn[data-v="'+e.key+'"]'); if(b) b.click(); }
  });

  /* ─── SUBMIT ───────────────────────────────────────────────────── */
  function submit(){
    var acc=API.current(), r=score(S.answers);
    var entry={ ts:Date.now(), r:r, comment:(S.comment||'').trim(), code:S.code||'', label:S.label||'', leader:!!S.asLeader, checkin:S.asLeader?'':(S.code?S.checkin||'':'') };
    S.entry=entry; S.submitError=''; S.screen='loading'; render();
    var team=entry.leader?API.submitLeader(entry.code,entry):entry.code?API.submit(entry.code,entry,S.inviteToken):Promise.resolve();
    team.then(function(){
      // Your own copy. It isn't marked with the team, so the two can't be matched by name.
      return acc&&!entry.leader?API.saveResult(entry).then(function(){ entry.saved=true; },function(){}):null;
    }).then(function(){
      try{ sessionStorage.removeItem(DRAFT_KEY); }catch(e){}
      S.rows=null; S.adminFull=null; S.answers=blank(); S.comment=''; S.checkin=''; S.asLeader=false; S.inviteToken=''; go(entry.code&&!entry.leader?'done':'results');
    }).catch(function(e){ S.submitError=e.message; go('failed'); });
  }
  /* nothing was lost: the answers are still here to send again */
  function renderFailed(body){
    body.appendChild(el('<div class="callout" role="alert"><b>Your answers weren’t sent.</b> '+esc(S.submitError)+'</div>'));
    var row=el('<div class="meta"><button class="btn btn-p" id="again">Try again</button><button class="btn btn-ghost" id="own">See my own result</button></div>');
    row.querySelector('#again').onclick=submit; row.querySelector('#own').onclick=function(){ S.entry.code=''; go('results'); };
    body.appendChild(row);
  }

  /* ─── REPORT (individual and team) ─────────────────────────────── */
  function qLinkHtml(i){ return '<button type="button" class="q-link" data-q="'+i+'">'+esc(QS[i].title)+'</button>'; }
  function lowItems(r){ var idx=[]; r.answers.forEach(function(v,i){ if(v>0&&v<=2) idx.push(i); }); return idx.sort(function(a,b){return r.answers[a]-r.answers[b];}).slice(0,4); }

  function renderReport(body, r, opts){
    opts=opts||{};
    var q=QUAD[r.quadrant], team=!!opts.team, fa=FOCUS[r.focus];
    var label = r.zone ? 'Decline · Stalled' : r.quadrant;
    var chipTxt = team ? ('Team result · '+r.n+' response'+(r.n===1?'':'s')) : (opts.when?('Result from '+opts.when):'Your result');
    body.appendChild(el('<div><span class="chip" style="background:'+q.fill+';color:'+(q.pale?q.ink+';border:1px solid #EBD3D3':'#fff')+'">'+esc(chipTxt)+'</span></div>'));
    body.appendChild(el('<div class="res-h" style="color:'+q.ink+'">'+esc(label)+'</div>'));
    body.appendChild(el('<div class="res-sub">'+esc(r.zone?STALL.tag:q.tag)+'</div>'));

    if(team){ var _qs=opts.team.qstats; opts.team.gapIdx=r.n>1?QS.map(function(_,i){return i;}).filter(function(i){return _qs[i].sd>=0.9;}).sort(function(a,b){return _qs[b].sd-_qs[a].sd;}).slice(0,4):[]; opts.team.gaps=opts.team.gapIdx.map(function(i){return QS[i].title;}); }
    var sum=el('<div class="sumbox"><div class="sumload"><i class="spin"></i> Writing your situation summary…</div></div>');
    body.appendChild(sum);
    getSummary(r,{team:team,spread:opts.team&&opts.team.gaps}).then(function(s){
      if(!sum.isConnected) return;
      var html='<p class="res-para" style="margin-bottom:10px">'+esc(s.opening)+'</p><p class="res-para" style="margin-bottom:0">'+esc(s.pact_analysis)+'</p>';
      if(team && s.team_note) html+='<p class="res-para" style="margin:10px 0 0">'+esc(s.team_note)+'</p>';
      sum.innerHTML=html; sum._sum=s;
      var host=body.querySelector('[data-sym]'); if(host){ host.innerHTML=(s.symptoms||[]).map(function(b){return '<li>'+esc(b)+'</li>';}).join(''); }
      var fh=body.querySelector('[data-focus]'); if(fh && s.focus){ fh.textContent=s.focus; }
    });

    var you=team&&opts.you?opts.you:null, YL=opts.leader?(opts.myLabel||'My result'):'You', OL=opts.leader?'Team':'Others-Avg';
    body.appendChild(el('<div class="section-h">'+(team?(you?(opts.leader?YL+' and the team':'You and others'):'Where your team stands'):'Where you stand')+'</div>'));
    body.appendChild(el('<div class="matrix-wrap">'+matrixSVG(team?opts.team.points:[],{heart:r.heart,head:r.head},r.quadrant,!!r.zone,you&&{heart:you.heart,head:you.head},team?opts.team.earlier:null)+
      legendHtml(team?(you?[['#1B3A5C',opts.leader?YL:'You']]:[]).concat([['#A1742C',(opts.leader?'Latest average':OL)+' ('+r.n+')']]).concat(opts.team.earlier&&opts.team.earlier.length?[['hollow','Earlier average']]:[]).concat([['small',opts.leader?'All this survey':'Each separate response']]):[['#A1742C','You']])+'</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 6px">'+(team&&opts.leaderMissing?'Choose a saved result when you create the code, or answer as the leader, and your result is plotted here next to the team. ':'')+(team&&opts.team.earlier&&opts.team.earlier.length?'Hollow dots are the averages of your earlier team surveys. ':'')+'The dividing lines sit at 3.5 on each axis; the dashed box is the Stalled zone (2.0 to 3.5 on both axes).</p>'));

    renderHeartHead(body,r,opts);
    body.appendChild(el('<div class="section-h">PACT scores'+(team?(you?' ('+YL.toLowerCase()+' and '+OL+')':' (team average and range)'):' and ranges')+'</div>'));
    var secStats=[];
    SEC_ORDER.forEach(function(k){
      var v=r[k], b=band(v), s=SECS[k];
      var idxs=QS.map(function(_,i){return i;}).filter(function(i){return QS[i].s===k;});
      var own=idxs.map(function(i){return r.answers[i]||0;}).filter(Boolean);
      var rg = team ? opts.team.range[k] : (own.length?[Math.min.apply(null,own),Math.max.apply(null,own)]:null), rng='';
      if(!team && own.length){ var m=mean(own); secStats.push({k:k,sd:Math.sqrt(mean(own.map(function(x){return (x-m)*(x-m);}))),rg:rg}); }
      if(rg){ rng='<span class="rng" style="left:'+(((rg[0]-0.5)/5)*100)+'%;width:'+Math.max(1.5,((rg[1]-rg[0]+1)/5)*100)+'%"></span>'; }
      var heartTag=function(qd){ return (qd.s==='p'||qd.s==='c')?' <span class="blktag" style="background:'+s.wash+';color:'+s.dark+'">'+(qd.s==='p'||qd.blk==='care'?'<span class="heart-g">\u2665</span> ':'')+esc(BLOCKS[qd.blk].name.replace('Coaching ',''))+'</span>':''; };
      var qlink=function(i){ return '<button type="button" class="q-link" data-q="'+i+'">'+esc(QS[i].title)+'</button>'; };
      var rows= team
        ? '<tr><th>Question</th><th>'+YL+'</th><th>'+OL+'</th><th>Range</th><th>Variation</th></tr>'+idxs.map(function(i){ var qd=QS[i], st=opts.team.qstats[i], yv=you?(you.answers[i]||0):0, d=yv?st.avg-yv:0, col=Math.abs(d)<1?'':d<0?'#B3261E':'#2C6B3C';
            return '<tr class="'+(opts.team.gapIdx.indexOf(i)>=0?'var-hi':'')+'"><td>'+qlink(i)+heartTag(qd)+'</td><td><b>'+(yv||'—')+'</b></td><td><b style="color:'+col+'">'+st.avg.toFixed(1)+'</b></td><td style="color:#9AA3AB">'+st.min+'\u2013'+st.max+'</td><td>'+spreadBar(st.sd)+'</td></tr>'; }).join('')
        : idxs.map(function(i){ var qd=QS[i], sc=r.answers[i]||0;
            return '<tr><td>'+qlink(i)+heartTag(qd)+'</td><td class="bar"><i style="width:'+(sc/5*100)+'%;background:'+s.color+'"></i></td><td><b>'+sc+'</b></td></tr>'; }).join('');
      var row=el('<div class="rbar-row"><button type="button" class="rbar-head" aria-expanded="false"><span class="rbar-top"><span class="rbar-name"><span class="chev">\u25B8</span> <span style="color:'+s.color+'">'+s.letter+'</span> \u00B7 '+s.name+(s.axisLabel?' <span style="color:#9AA3AB;font-weight:500">('+s.axisLabel+')</span>':'')+'</span><span class="rbar-right"><span class="rbar-val" style="color:'+BAND_COLOR[b]+'">'+(you?YL+' '+you[k].toFixed(1)+' \u00B7 '+OL+' ':'')+v.toFixed(1)+' \u00B7 '+b+(rg?' <span style="color:#9AA3AB;font-weight:500;text-transform:none">'+(team?'range ':'item range ')+rg[0].toFixed(1)+'\u2013'+rg[1].toFixed(1)+'</span>':'')+'</span><span class="rbar-toggle">View questions</span></span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+Math.round(v/5*100)+'%;background:'+s.color+'"></span>'+rng+'</span></button><div class="rbar-q" hidden><table class="qt-table'+(team?' cmp-table':'')+'">'+rows+'</table></div></div>');
      var hd=row.querySelector('.rbar-head'), pn=row.querySelector('.rbar-q');
      row.querySelectorAll('.q-link').forEach(function(bn){ bn.onclick=function(e){ e.stopPropagation(); qPopup(+bn.getAttribute('data-q')); }; });
      hd.onclick=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide questions':'View questions'; };
      body.appendChild(row);
    });
    body.appendChild(el('<p class="hint" style="margin:-4px 0 6px">Select a section to see its questions'+(team?': the '+(opts.leader?'leader’s answer, the team average':'your answer, the Others-Avg')+', the range, and the variation':' and your score')+'. The grey band shows the '+(team?'spread across responses':'spread of your own answers')+'. Select a question to read it with its 1, 3 and 5 answers.</p>'));
    renderBlocks(body,r,opts);
    if(!team && secStats.length>1){
      var top2=secStats.slice().sort(function(a,b){return b.sd-a.sd;}).slice(0,2);
      body.appendChild(el('<div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Most variation in your answers:</b> '+top2.map(function(x){return SECS[x.k].letter+' \u00B7 '+SECS[x.k].name+' (items '+x.rg[0]+'\u2013'+x.rg[1]+')';}).join(' and ')+'. Strengths and gaps sit side by side there; open those sections to see which items pull the score up or down.</div>'));
    }

    body.appendChild(el('<div class="section-h">What this typically feels like</div>'));
    var bl=(r.zone?STALL.bullets:(r.quadrant==='Elite'&&r.focus==='Sustain'?q.bulletsSustain:q.bullets));
    body.appendChild(el('<ul class="sym" data-sym>'+bl.map(function(b){return '<li>'+esc(b)+'</li>';}).join('')+'</ul>'));

    body.appendChild(el('<div class="section-h">Where to focus first</div>'));
    r.lowest.forEach(function(l){ var s=SECS[l.k];
      body.appendChild(el('<div class="focus-card" style="border-left-color:'+s.color+'"><h4>'+s.letter+' · '+s.name+': '+l.v.toFixed(1)+'</h4><p>'+esc(ADVICE[l.k])+'</p></div>')); });

    if(team){
      var qs=opts.team.qstats, ids=QS.map(function(_,i){return i;});
      var lowest=ids.slice().sort(function(a,b){return qs[a].avg-qs[b].avg;}).slice(0,3);
      var best=ids.slice().sort(function(a,b){return qs[b].avg-qs[a].avg;}).slice(0,3);
      var gaps=opts.team.gapIdx;
      var li=function(list,f){ return '<ul style="margin:6px 0 0 18px">'+list.map(function(i){return '<li>'+qLinkHtml(i)+' ('+f(i)+')</li>';}).join('')+'</ul>'; };
      body.appendChild(el('<div class="two"><div class="callout"><b>Lowest-rated items</b>'+li(lowest,function(i){return qs[i].avg.toFixed(1);})+'</div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Highest-rated items</b>'+li(best,function(i){return qs[i].avg.toFixed(1);})+'</div></div>'));
      if(gaps.length) body.appendChild(el('<div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Where your team sees it differently.</b> Responses vary most on these items. Start the conversation here; the disagreement is the insight.'+li(gaps,function(i){return qs[i].min+'–'+qs[i].max+' range';})+'</div>'));
    } else {
      var low=lowItems(r);
      if(low.length) body.appendChild(el('<div class="callout"><b>Your lowest-rated items.</b> Start the conversation with your team here:<ul style="margin:6px 0 0 18px">'+low.map(function(i){return '<li>'+qLinkHtml(i)+' ('+r.answers[i]+')</li>';}).join('')+'</ul></div>'));
    }

    renderReadings(body,r);

    body.querySelectorAll('.q-link').forEach(function(bn){ bn.onclick=function(e){ e.stopPropagation(); qPopup(+bn.getAttribute('data-q')); }; });
    body.appendChild(el('<div class="section-h">Your recommended focus area</div>'));
    body.appendChild(el('<div class="track" style="border-left:5px solid '+fa.color+'"><h3>'+r.focus+'</h3><div class="tl">'+esc(fa.tagline)+'</div><p>'+esc(fa.why)+'</p><p style="margin-top:8px"><em data-focus style="font-style:normal;font-weight:600"></em></p><div class="group-h" style="color:#175A87">Your first 90 days</div><ol>'+fa.first90.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ol></div>'));
  }

  /* ─── BLOCKS AND READINGS (Team Culture) ───────────────────────── */
  /* a bar with its range band: rg = [low, high] on the 1 to 5 scale */
  function rangeBand(rg){ return rg?'<span class="blk-rng" style="left:'+(((rg[0]-0.5)/5)*100)+'%;width:'+Math.max(1.5,((rg[1]-rg[0]+1)/5)*100)+'%"></span>':''; }
  function rangeTxt(rg){ return rg?' <span class="blk-rg">range '+rg[0].toFixed(1)+'\u2013'+rg[1].toFixed(1)+'</span>':''; }
  function itemRange(r,pick){ var v=[]; QS.forEach(function(q,i){ if(r.answers[i]>0&&pick(q)) v.push(r.answers[i]); }); return v.length?[Math.min.apply(null,v),Math.max.apply(null,v)]:null; }
  function renderBlocks(body,r,opts){
    if(!r.blocks) return;
    var team=opts&&opts.team;
    body.appendChild(el('<div class="section-h">The six blocks'+(team?' (average and range)':' and ranges')+'</div>'));
    body.appendChild(el('<div class="blocks">'+BLOCK_ORDER.map(function(k){ var v=r.blocks[k], sc=SECS[BLOCKS[k].s], b=band(v);
      var rg=team?opts.team.blockRange&&opts.team.blockRange[k]:itemRange(r,function(q){return q.blk===k;});
      return '<div class="blk"><div class="blk-top"><span>'+esc(BLOCKS[k].name)+'</span><span><b style="color:'+BAND_COLOR[b]+'">'+v.toFixed(1)+'</b>'+rangeTxt(rg)+'</span></div><div class="blk-track"><i style="width:'+Math.round(v/5*100)+'%;background:'+sc.color+'"></i>'+rangeBand(rg)+'</div></div>'; }).join('')+'</div>'));
    body.appendChild(el('<p class="hint" style="margin:6px 0 6px">Each block is the average of four questions: Connecting, Belonging and Coaching Care make up Heart; Coaching Challenge, Accountability and Transparency make up Head. The grey band shows the '+(team?'spread across responses':'spread of your own answers')+'.</p>'));
  }
  /* Heart and Head: the two averages with their ranges, and why balance is best */
  function renderHeartHead(body,r,opts){
    var team=opts&&opts.team, hr, dr;
    if(team){ hr=opts.team.hhRange&&opts.team.hhRange.heart; dr=opts.team.hhRange&&opts.team.hhRange.head; }
    else { hr=itemRange(r,function(q){return q.s==='p'||q.h;}); dr=itemRange(r,function(q){return !(q.s==='p'||q.h);}); }
    var rows=[['Heart','How it feels to be on this team: Connecting, Belonging, Coaching Care',r.heart,hr,'#4E9055'],['Head','How the team gets things done: Coaching Challenge, Accountability, Transparency',r.head,dr,'#3E99D2']];
    body.appendChild(el('<div class="section-h">Heart and Head'+(team?' (team average and range)':' and ranges')+'</div>'));
    rows.forEach(function(x){ var b=band(x[2]);
      body.appendChild(el('<div class="rbar-row"><div class="rbar-head" style="cursor:default"><span class="rbar-top"><span class="rbar-name"><span style="color:'+x[4]+'">'+x[0]+'</span> <span style="color:#9AA3AB;font-weight:500">'+esc(x[1])+'</span></span><span class="rbar-right"><span class="rbar-val" style="color:'+BAND_COLOR[b]+'">'+x[2].toFixed(1)+' \u00B7 '+b+(x[3]?' <span style="color:#9AA3AB;font-weight:500;text-transform:none">range '+x[3][0].toFixed(1)+'\u2013'+x[3][1].toFixed(1)+'</span>':'')+'</span></span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+Math.round(x[2]/5*100)+'%;background:'+x[4]+'"></span>'+(x[3]?'<span class="rng" style="left:'+(((x[3][0]-0.5)/5)*100)+'%;width:'+Math.max(1.5,((x[3][1]-x[3][0]+1)/5)*100)+'%"></span>':'')+'</span></div></div>'));
    });
    var d=r.heart-r.head, gap=Math.abs(d).toFixed(1), who=team?'Your team':'You', txt;
    if(Math.abs(d)<0.4) txt=(r.heart>=3.5&&r.head>=3.5)?'Heart and Head are in balance, and both are strong. That is what high performance for the right reasons looks like: people care, and they hold each other to a high standard. Protect both as you grow.':(r.heart<3.5&&r.head<3.5)?'Heart and Head are in balance, but both have room to grow. Build them together: each one makes the other easier.':'Heart and Head are close to each other, with one just either side of the 3.5 line. A small step on the lower one puts you in a different place on the plot.';
    else if(d>0) txt='Heart is ahead of Head by '+gap+'. People care, and the discipline to turn that into results is the gap. Look at Accountability and Coaching Challenge first.';
    else txt='Head is ahead of Heart by '+gap+'. Results are being delivered, but the foundation under them is thin. Look at Connecting, Belonging and Coaching Care first.';
    body.appendChild(el('<p class="res-para" style="margin:10px 0 4px">'+esc(txt)+'</p>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 8px"><b>Why balance is best.</b> Heart without Head is care without follow-through; Head without Heart is results that people stop wanting to deliver. Each makes the other work: care makes people willing to be challenged, and challenge makes care mean something. The closer the two bars sit, the less '+(team?'your team has':'you have')+' to trade one for the other.</p>'));
  }

  /* Care vs Challenge, the Heart and Head trade-off, and whether growth commitments are carried (Coaching Care next to A4). */
  function renderReadings(body,r){
    if(!r.blocks) return;
    var care=r.blocks.care, chal=r.blocks.chal, out=[];
    if(care-chal>=1) out.push('<b>Care ahead of Challenge.</b> Your team supports more than it stretches. Raise the bar and say the straight thing, kindly.');
    else if(chal-care>=1) out.push('<b>Challenge ahead of Care.</b> Your team stretches more than it supports. Add the personal check-in and the growth conversation that make the stretch land.');
    if(Math.abs(r.heart-r.head)>=1) out.push('<b>A trade-off.</b> Your team is trading one for the other: '+(r.heart>r.head?'Heart':'Head')+' is carrying the result while '+(r.heart>r.head?'Head':'Heart')+' is thin.');
    out.forEach(function(h){ body.appendChild(el('<div class="callout" style="margin-top:12px">'+h+'</div>')); });
    var a4i=qIndex('A4'), a4=r.answers[a4i]||0;
    if(a4&&care){
      var hi=care>=3.5, ah=a4>=3.5;
      var row=hi&&ah?['Care high, A4 high','Commitments are made and carried','Keep the rhythm']:hi?['Care high, A4 low','Good conversations that don\’t stick','Track growth commitments in the weekly rhythm']:ah?['Care low, A4 high','Tasks get done; people don\’t grow','Run the Growing step in every one-to-one']:['Both low','No development loop yet','Start with a weekly one-to-one'];
      body.appendChild(el('<div class="callout" style="margin-top:12px;background:#F4F1EA"><b>Handoff: Coaching Care and Commitments kept.</b> Coaching Care creates growth commitments; Accountability sustains them. Coaching Care '+care.toFixed(1)+', '+qLinkHtml(a4i)+' (A4) '+a4.toFixed(1)+': <b>'+esc(row[0])+'</b>. '+esc(row[1])+'. Where to look: '+esc(row[2])+'.</div>'));
    }
  }
  /* Team results only: how the leader's own answers compare, and Heart and Head by one-to-one frequency. */
  function renderTeamExtras(body,agg,entries,leader){
    if(leader){
      var lr=leader.r, rows=QS.map(function(q,i){ return {i:i,q:q,lv:lr.answers[i]||0,tv:agg.qstats[i].avg}; });
      var blind=rows.filter(function(x){return x.lv-x.tv>=1;}), unseen=rows.filter(function(x){return x.tv-x.lv>=1;});
      var li=function(l){ return '<ul style="margin:6px 0 0 18px">'+l.map(function(x){return '<li>'+qLinkHtml(x.i)+' (leader '+x.lv+', team '+x.tv.toFixed(1)+')</li>';}).join('')+'</ul>'; };
      body.appendChild(el('<div class="section-h">Leader\’s view and the team</div>'));
      var dirI=qIndex('A1'), dir=rows[dirI];
      body.appendChild(el('<div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>The clearest test: '+qLinkHtml(dirI)+' (A1).</b> The leader answered '+dir.lv+'; the team averages '+dir.tv.toFixed(1)+'. '+(Math.abs(dir.lv-dir.tv)<1?'They see it the same way.':dir.lv>dir.tv?'The leader sees more clarity than the team does.':'The team sees more clarity than the leader does.')+'</div>'));
      body.appendChild(el('<div class="two"><div class="callout"><b>Blind spots</b><br><span style="font-size:12px">The leader scores these a point or more above the team.</span>'+(blind.length?li(blind):'<p style="margin-top:6px">None.</p>')+'</div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Unseen strengths</b><br><span style="font-size:12px">The leader scores these a point or more below the team.</span>'+(unseen.length?li(unseen):'<p style="margin-top:6px">None.</p>')+'</div></div>'));
    }
    var groups=CHECKINS.map(function(c){ var es=entries.filter(function(e){return e.checkin===c[0];}); return {c:c,es:es}; });
    if(groups.some(function(g){return g.es.length;})){
      body.appendChild(el('<div class="section-h">One-to-ones with the leader</div>'));
      body.appendChild(el('<p class="hint" style="margin:0 0 8px">Heart and Head split by how many one-to-ones people had with the leader in the last month. It is the first lever to grow as a leader. Groups of one or two are small, so read them with care.</p>'));
      body.appendChild(el('<table class="qt-table cmp-table"><tr><th>One-to-ones</th><th>People</th><th>Heart</th><th>Head</th></tr>'+groups.map(function(g){ var n=g.es.length, ok=n>=MIN_TEAM;
        return '<tr><td>'+esc(g.c[1])+'</td><td>'+n+'</td><td><b>'+(n?avg(g.es.map(function(e){return e.r.heart;})).toFixed(1):'\—')+'</b></td><td><b>'+(n?avg(g.es.map(function(e){return e.r.head;})).toFixed(1):'\—')+'</b></td></tr>'; }).join('')+'</table>'));
    }
  }

  /* The question behind a row: what it asks and what a 1, 3, and 5 look like. */
  function qPopup(i){
    var q=QS[i];
    modal(q.title,function(b){
      b.parentNode.classList.add('hlg-q');
      b.innerHTML='<div class="hlg-q-sub">'+esc(q.t)+'</div>'+
        '<div class="hlg-q-an"><b>1</b><span>'+esc(q.a1)+'</span></div><div class="hlg-q-an"><b>3</b><span>'+esc(q.a3)+'</span></div><div class="hlg-q-an"><b>5</b><span>'+esc(q.a5)+'</span></div>'+
        '<div class="hlg-q-note">2 and 4 are the in-between points.</div>';
    });
  }

  function printBtn(){ var b=el('<button class="btn btn-ghost noprint" style="margin:18px 0 0">Print or save as PDF</button>'); b.onclick=function(){ window.print(); }; return b; }

  /* ─── THANK YOU (someone who answered with a team code) ───────────── */
  function renderDone(body){
    var en=S.entry; if(!en){ go('intro'); return; }
    var lead=S.leaderFirst||'Your team leader';
    body.appendChild(el('<h2 style="font-size:24px;font-weight:800;margin-bottom:6px">Thank you</h2>'));
    body.appendChild(el('<p class="res-para">Your answers were added to <b>'+esc(en.label||en.code)+'</b> without your name. '+esc(lead)+' sees results once 3 people have answered.</p>'));
    var mine=el('<p style="margin:0 0 6px"><button class="btn btn-ghost" id="mr">See your own result</button></p>');
    mine.querySelector('#mr').onclick=function(){ go('results'); };
    body.appendChild(mine);
    body.appendChild(el('<div class="section-h">See where you stand</div>'));
    var offer=el('<div class="offers"><div class="callout"><b>Leadership checks</b><br><span style="font-size:13px">How do you inspire, and where does your energy go? Eighteen questions on Centeredness, ten on Maturity.</span><p style="margin-top:8px"><a class="btn btn-p" href="'+SITE.inspire+'" style="text-decoration:none">Inspirational Check</a> <a class="btn btn-p" href="'+SITE.maturity+'" style="text-decoration:none">Maturity Check</a></p></div><div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Team Culture Check</b><br><span style="font-size:13px">Twenty-four questions on heart and head. Run it for your whole team with a survey code.</span><p style="margin-top:8px"><button class="btn btn-p" id="own1">Start your own</button></p></div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Culture Portal</b><br><span style="font-size:13px">Turn your values into behaviors your team names, practices, and recognizes every week. Free for 30 days.</span><p style="margin-top:8px"><a class="btn btn-p" href="'+PORTAL+'?mode=create" style="text-decoration:none">Explore the portal</a></p></div></div>');
    offer.querySelector('#own1').onclick=function(){ resetSurvey(false); go('intro'); };
    body.appendChild(offer);
  }

  /* ─── RESULTS SCREEN ───────────────────────────────────────────── */
  function renderResults(body){
    var en=S.entry; if(!en){ go('intro'); return; }
    if(en.leader){ body.appendChild(el('<div class="callout noprint" style="margin-bottom:16px">Your answers were saved as the <b>leader’s view</b> for <b>'+esc(en.label||en.code)+'</b>. They never count toward the team result; they appear as a separate dot on the team’s matrix, next to the team average.</div>')); }
    else if(en.code){ body.appendChild(el('<div class="callout noprint" style="margin-bottom:16px">Your answers were added to <b>'+esc(en.label||en.code)+'</b> without your name. Your team leader sees results once 3 people have answered.</div>')); }
    renderReport(body,en.r);
    body.appendChild(printBtn());
    if(!en.leader) renderSaveBox(body,en);
    renderShare(body);
    var again=el('<div class="noprint" style="margin-top:20px;text-align:center"><button class="btn-link">Retake the check</button></div>');
    again.querySelector('button').onclick=function(){ resetSurvey(false); go('intro'); };
    body.appendChild(again);
  }

  function renderSaveBox(body,en){
    var acc=API.current();
    if(acc){
      var saved=el('<div class="save-box noprint"><div class="saved-note">'+(en.saved?'✓ Saved to your account ('+esc(acc.email)+').':'This result isn’t in your account yet.')+'</div><p style="margin-top:8px">Open your account to see all your saved reports and track how you move on the matrix over time.</p></div>');
      var g=el('<button class="btn btn-p" style="margin-top:12px">Go to your account →</button>'); g.onclick=function(){ S.rows=null; go('account'); };
      if(!en.saved){ g.textContent='Save it to your account'; g.onclick=function(){ API.saveResult(en).then(function(){ en.saved=true; S.rows=null; render(); }).catch(function(e){ g.textContent=e.message; }); }; }
      saved.appendChild(g); body.appendChild(saved); return;
    }
    var box=el('<div class="save-box noprint authbox"><h3>Save your result and track your progress</h3><p>Optional and free. An account keeps this result so you can compare it next time, and lets you run the check for your team. The same account works in the Culture Portal.</p></div>');
    var host=el('<div></div>'); box.appendChild(host);
    authPanel(host,{
      modes:['create','signin','reset'], mode:S.authMode, onMode:function(m){ S.authMode=m; },
      createLabel:'Create account and save', signinLabel:'Sign in and save', keep:keepEntry,
      onDone:function(){ S.rows=null; render(); }   // the sign-in listener below saves the result
    });
    body.appendChild(box);
  }

  /* Invite others: a team survey with a code (combined results, tracked invitations) or a plain link. */
  function slug(t){ return String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||'team'; }
  function suggestCode(label){ return slug(label)+'-'+Math.random().toString(36).slice(2,6); }
  function renderShare(body){
    var url=pageUrl();
    var box=el('<div class="save-box noprint share-box"><h3>Invite others</h3><p>The model is most useful in conversation: compare scores to see where heart and head look different from where each person sits.</p>'+
      '<div class="share-opt"><h4>Team survey with a code <span class="rec">recommended</span></h4><p>Create a survey code and invite people by email. Everyone answers on their own and you get one team result: the average, the spread, and where people see it differently. You see how many have answered and can send reminders.</p><div class="share-code"></div></div>'+
      '<div class="share-opt"><h4>Or just copy a link</h4><p>Anyone with the link can take the check, but each person sees only their own result. Answers are not combined into a team result, and you cannot track who has responded.</p>'+
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="btn btn-ghost" id="cp">Copy link to share</button><span id="cpd" style="font-size:12px;color:#3A7242"></span></div></div></div>');
    box.querySelector('#cp').onclick=function(){ var n=box.querySelector('#cpd');
      try{ navigator.clipboard.writeText(url).then(function(){ n.textContent='Link copied.'; },function(){ n.textContent=url; }); }catch(e){ n.textContent=url; } };
    body.appendChild(box);
    paintShareCode(box.querySelector('.share-code'));
  }
  function paintShareCode(host){
    var acc=API.current();
    if(!acc){
      host.innerHTML='<button class="btn btn-p" id="sg">Sign in or create a free account</button>';
      host.querySelector('#sg').onclick=function(){ modal('Sign in to run a team survey',function(b,close){ authPanel(b,{modes:['signin','create','reset'],mode:'signin',keep:keepEntry,onDone:close}); }); };
      return;
    }
    host.innerHTML='<p class="hint">Loading\u2026</p>';
    Promise.all([API.listCodes(),API.loadResults(),API.teams()]).then(function(ab){
      var codes=ab[0], saved=ab[1]||[], teams=ab[2]||[], org=acc.org;
      host.innerHTML='';
      var pick=el('<div class="fg"><label for="sc_pick">Survey code</label><select id="sc_pick"></select></div>');
      var sel=pick.querySelector('select');
      sel.appendChild(el('<option value="">Create a new survey code</option>'));
      codes.forEach(function(c){ sel.appendChild(el('<option value="'+esc(c.code)+'">'+esc(c.label)+' ('+esc(c.code)+')'+(c.closed?' \u00B7 closed':'')+'</option>')); });
      if(S.shareCode && codes.some(function(c){return c.code===S.shareCode;})) sel.value=S.shareCode;
      var form=el('<div class="share-new"><div class="share-new-row"><div class="fg"><label for="sc_label">Name</label><input type="text" id="sc_label" /></div><div class="fg"><label for="sc_code">Code</label><input type="text" id="sc_code" /></div></div><div class="fg"><label for="sc_base">Compare the team with your result from</label><select id="sc_base"></select></div>'+(teams.length?'<div class="fg"><label for="sc_team">Team in the '+esc(org.name)+' portal</label><select id="sc_team"><option value="">None. Keep it out of the portal</option>'+teams.map(function(x){ return '<option value="'+x.id+'"'+(x.id===S.newTeam?' selected':'')+'>'+esc(x.name)+'</option>'; }).join('')+'</select><p class="hint" style="margin-top:4px">You can invite the whole team at once. Leaders and admins there see its combined scores, never single answers or comments.</p></div>':'')+'<button class="btn btn-p" id="sc_go">Create code and invite people</button><div class="msg"></div></div>');
      var panel=el('<div></div>');
      var d=new Date(), nm='Team survey '+d.toLocaleDateString(undefined,{month:'short',year:'numeric'});
      var bsel=form.querySelector('#sc_base');
      bsel.appendChild(el('<option value="">No saved result yet (you can answer as the leader later)</option>'));
      saved.forEach(function(row,i){ var rr=row.r; bsel.appendChild(el('<option value="'+esc(row.id)+'"'+(i===0?' selected':'')+'>'+esc(fmtDate(row.ts)+' \u00B7 '+(rr.zone?'Stalled':rr.quadrant)+', Heart '+rr.heart.toFixed(1)+', Head '+rr.head.toFixed(1))+'</option>')); });
      var tsel=form.querySelector('#sc_team'), named=function(){ var o=tsel&&tsel.value&&tsel.selectedOptions[0]; return o?o.textContent+' '+d.toLocaleDateString(undefined,{month:'short',year:'numeric'}):nm; };
      form.querySelector('#sc_label').value=named(); form.querySelector('#sc_code').value=suggestCode(named());
      if(tsel) tsel.onchange=function(){ form.querySelector('#sc_label').value=named(); form.querySelector('#sc_code').value=suggestCode(named()); };
      form.querySelector('#sc_label').oninput=function(){ form.querySelector('#sc_code').value=suggestCode(this.value); };
      form.querySelector('#sc_go').onclick=function(){
        var label=form.querySelector('#sc_label').value, code=form.querySelector('#sc_code').value;
        var pickId=bsel.value, baseRow=saved.filter(function(x){return String(x.id)===String(pickId);})[0]||null;
        var go2=this; go2.disabled=true; API.addCode(label,code,baseRow,tsel&&tsel.value).then(function(c){ S.shareCode=c; S.newTeam=''; S.adminCodes=null; paintShareCode(host); })
          .catch(function(e){ go2.disabled=false; form.querySelector('.msg').innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
      };
      function show(){
        panel.innerHTML=''; S.shareCode=sel.value;
        form.style.display=sel.value?'none':'';
        if(sel.value){
          var code=sel.value;
          invitePanel(panel,{ code:code });
        }
      }
      sel.onchange=show;
      host.appendChild(pick); host.appendChild(form); host.appendChild(panel); show();
      var mg=el('<p class="hint" style="margin-top:8px"></p>'); mg.innerHTML='<button class="btn-link" id="sc_all">See all your team surveys on your account</button>';
      mg.querySelector('#sc_all').onclick=function(){ S.adminCodes=null; S.rows=null; go('account'); }; host.appendChild(mg);
    }).catch(function(e){ host.innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
  }

  function setMsg(node,cls,t){ node.innerHTML='<div class="'+cls+'">'+esc(t)+'</div>'; }

  /* ─── INDIVIDUAL ACCOUNT ───────────────────────────────────────── */
  function pillFor(r){ var q=QUAD[r.quadrant]; return '<span class="pill" style="background:'+q.fill+(q.pale?';color:'+q.ink+';border:1px solid #EBD3D3':'')+'">'+esc(r.zone?'Stalled':r.quadrant)+'</span>'; }
  function renderAccount(body){
    var acc=API.current(); if(!acc){ go('intro'); return; }
    if(S.rows===null||S.adminCodes===null){
      body.appendChild(el('<p class="hint">Loading your account…</p>'));
      Promise.all([API.loadResults(),API.listCodes(),API.teams()]).then(function(a){ S.rows=a[0]; S.adminCodes=a[1]; S.teams=a[2]; render(); })
        .catch(function(e){ body.innerHTML='<div class="callout" role="alert"><b>Your account didn’t load.</b> '+esc(e.message)+'</div>'; });
      return;
    }
    var head=el('<div class="acct-head"><div><div class="acct-hi">'+(acc.name?esc(acc.name.split(' ')[0]):'Welcome back')+'</div><div class="acct-email">'+esc(acc.email)+'</div></div><div class="acct-actions"><button class="btn btn-p" id="new">Start a new check</button>'+'</div></div>');
    head.querySelector('#new').onclick=function(){ resetSurvey(false); go('intro'); };
    body.appendChild(head);
    if(!S.rows.length){ body.appendChild(el('<div class="save-box"><p>No saved results yet. Take the check to see where you stand.</p></div>')); }
    else {
      body.appendChild(el('<div class="section-h">Your movement on the matrix</div>'));
      var rs=S.rows.slice().reverse();
      body.appendChild(el('<div class="matrix-wrap">'+matrixSVG(rs.slice(0,-1).map(function(e){return {heart:e.r.heart,head:e.r.head};}),{heart:S.rows[0].r.heart,head:S.rows[0].r.head},S.rows[0].r.quadrant)+legendHtml([['#A1742C','Latest result']].concat(rs.length>1?[['small','Earlier results']]:[]))+'</div>'));
      if(S.rows.length>=2){
        var fr=S.rows[S.rows.length-1].r, lr=S.rows[0].r;
        var mkd=function(name,now,was){ var d=+(now-was).toFixed(1), col=d>0.1?'#2E7D4F':d<-0.1?'#B3261E':'#5B6570', arrow=d>0.1?'↑':d<-0.1?'↓':'→', sign=d>0?'+':'';
          return '<div class="delta-chip"><span class="dn">'+name+'</span><span class="dv" style="color:'+col+'">'+now.toFixed(1)+' <span style="font-size:10px">'+arrow+' '+sign+d.toFixed(1)+'</span></span></div>'; };
        body.appendChild(el('<div class="delta-row">'+mkd('Heart',lr.heart,fr.heart)+mkd('Head',lr.head,fr.head)+SEC_ORDER.map(function(k){ return mkd(SECS[k].letter+' · '+SECS[k].name.split(' ')[0],lr[k],fr[k]); }).join('')+'</div>'));
        body.appendChild(el('<p class="hint" style="margin:6px 0 0">Change in Heart, Head and each section since your first check.</p>'));
      }
    }

    body.appendChild(el('<div class="section-h">Team surveys</div>'));
    var codes=S.adminCodes;
    if(!codes.length){ body.appendChild(el('<p class="hint">No team surveys yet. Use \u201CInvite others\u201D below to create a survey code and invite your team.</p>')); }
    codes.forEach(function(c){
      var inv=c.invites||[], teams=S.teams||[];
      var card=el('<div class="rrow code-card"><div style="flex:1;min-width:200px"><div style="font-weight:700">'+esc(c.label)+(c.closed?' <span class="pill" style="background:#8C8472;margin-left:6px">Closed</span>':'')+'</div><div class="s"><code>'+esc(c.code)+'</code> \u00B7 '+c.count+' response'+(c.count===1?'':'s')+(inv.length?' \u00B7 '+inv.length+' invited':'')+' \u00B7 created '+fmtDate(c.created)+(c.teamName?' \u00B7 combined scores shared with '+esc(c.orgName)+' for '+esc(c.teamName):'')+'</div></div><div class="acct-actions"><button class="btn btn-ghost" data-a="inv">Invite and track</button><button class="btn btn-ghost" data-a="lead">Answer as the leader</button>'+(teams.length||c.team?'<button class="btn btn-ghost" data-a="share">Portal sharing</button>':'')+(S.confirmDel===c.code?'<span style="font-size:12px;color:#8A5A2B">Remove it and every answer? This can’t be undone.</span><button class="btn btn-ghost" data-a="yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost" data-a="no">Cancel</button>':'<button class="btn btn-ghost" data-a="del">Remove</button>')+'<button class="btn btn-p" data-a="view" '+((c.count||inv.length)?'':'disabled')+'>View results</button></div><div class="inv-host" style="display:none;flex-basis:100%;margin-top:8px"></div></div>');
      var ih=card.querySelector('.inv-host'), built=false;
      card.querySelector('[data-a=inv]').onclick=function(){
        var open=ih.style.display==='none'; ih.style.display=open?'':'none'; this.textContent=open?'Hide invitations':'Invite and track';
        if(open&&!built){ built=true; invitePanel(ih,{ code:c.code }); } };
      var sh=card.querySelector('[data-a=share]'); if(sh) sh.onclick=function(){ shareWindow(c,teams); };
      card.querySelector('[data-a=view]').onclick=function(){ openTeam(c.code); };
      card.querySelector('[data-a=lead]').onclick=function(){ API.codeInfo(c.code).then(function(i){ startLeader(c.code,c.label,i.leaderFirst); }); };
      var d=card.querySelector('[data-a=del]'); if(d) d.onclick=function(){ S.confirmDel=c.code; render(); };
      var y=card.querySelector('[data-a=yes]'); if(y) y.onclick=function(){ API.removeCode(c.code).then(function(){ S.confirmDel=null; if(S.adminCode===c.code) S.adminCode=null; S.adminCodes=null; render(); }); };
      var n=card.querySelector('[data-a=no]'); if(n) n.onclick=function(){ S.confirmDel=null; render(); };
      body.appendChild(card);
    });
    if(S.rows.length){
      body.appendChild(el('<div class="section-h">Your saved surveys</div>'));
      var list=el('<div class="svlist"></div>');
      S.rows.forEach(function(row){ var r=row.r, q=QUAD[r.quadrant];
        var minis=SEC_ORDER.map(function(k){ var v=r[k]||0, pct=Math.max(8,Math.round(v/5*100));
          return '<div class="mini"><div class="mini-l">'+SECS[k].letter+'</div><div class="mini-track"><div class="mini-fill" style="width:'+pct+'%;background:'+SECS[k].color+'"></div></div><div class="mini-v">'+v.toFixed(1)+'</div></div>'; }).join('');
        var card=el('<div class="svcard"><div class="svcard-top"><div><span class="sv-stage" style="background:'+q.fill+(q.pale?';color:'+q.ink+';border:1px solid #EBD3D3':'')+'">'+esc(r.zone?'Stalled':r.quadrant)+'</span> <span class="sv-total">Heart '+r.heart.toFixed(1)+' \u00B7 Head '+r.head.toFixed(1)+(row.label?' \u00B7 '+esc(row.label):'')+'</span></div><span class="sv-date">'+fmtDate(row.ts)+'</span></div><div class="minis">'+minis+'</div><div class="svcard-foot">'+(S.confirmDel==='r:'+row.id?'<span style="font-size:12px;color:#8A5A2B">Remove this survey?</span><button class="btn btn-ghost sv-yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost sv-no">Cancel</button>':'<button class="btn btn-ghost sv-del">Remove</button><button class="btn btn-p sv-open">View results</button>')+'</div></div>');
        var so=card.querySelector('.sv-open'); if(so) so.onclick=function(){ S.viewRow=row; go('report'); };
        var sd=card.querySelector('.sv-del'); if(sd) sd.onclick=function(){ S.confirmDel='r:'+row.id; render(); };
        var sy=card.querySelector('.sv-yes'); if(sy) sy.onclick=function(){ API.deleteResult(row.id).then(function(){ S.confirmDel=null; S.rows=null; render(); }); };
        var sn=card.querySelector('.sv-no'); if(sn) sn.onclick=function(){ S.confirmDel=null; render(); };
        list.appendChild(card); });
      body.appendChild(list);
    }
    renderShare(body);
  }
  function openTeam(code){ S.adminCode=code; S.adminFull=null; go('teamResults'); }
  /* share the combined scores with a team in the portal, or stop */
  function shareWindow(c,teams){
    modal('Share with your portal',function(b,close){
      var org=(auth.current()||{}).org;
      b.innerHTML='<p class="res-para">Leaders and admins'+(org?' at '+esc(org.name):'')+' see the combined scores once 3 people have answered. They never see single answers or comments.</p><div class="fg"><label for="sw_t">Team</label><select id="sw_t"><option value="">Don’t share</option>'+teams.map(function(x){ return '<option value="'+x.id+'"'+(x.id===c.team?' selected':'')+'>'+esc(x.name)+'</option>'; }).join('')+'</select></div><button class="btn btn-p">Save</button><div class="msg"></div>';
      b.querySelector('button').onclick=function(){ API.share(c.code,b.querySelector('#sw_t').value).then(function(){ close(); S.adminCodes=null; render(); }).catch(function(e){ setMsg(b.querySelector('.msg'),'err-msg',e.message); }); };
    });
  }
  function renderSaved(body){
    var row=S.viewRow; if(!row){ go('account'); return; }
    body.appendChild(backBtn('Back to your account',function(){ go('account'); }));
    renderReport(body,row.r,{when:fmtDate(row.ts)});
    body.appendChild(printBtn());
  }

  /* ─── TEAM SURVEYS: SIGN IN ────────────────────────────────────── */
  function renderAdminAuth(body){
    body.appendChild(backBtn('Back',function(){ go('intro'); }));
    body.appendChild(el('<h2 style="font-size:22px;font-weight:800;margin-bottom:4px">Team surveys</h2>'));
    body.appendChild(el('<p class="res-para">Sign in, or create a free account, to run the check for your team and see its combined results. People answering don’t need an account.</p>'));
    var box=el('<div class="save-box authbox" style="margin-top:0"></div>'), host=el('<div></div>'); box.appendChild(host);
    authPanel(host,{ modes:['signin','create','reset'], mode:'signin', onDone:afterSignIn });
    body.appendChild(box);
  }

  function exportTeam(entries,code){
    var rd=function(v){ return Math.round(v*10)/10; };
    var avg=function(f){ return entries.length?rd(entries.reduce(function(a,e){return a+f(e);},0)/entries.length):''; };
    var sum=[['Measure','Team average']].concat([['Heart (P1-P8, C1-C4)',function(e){return e.r.heart;}],['Head (C5-C8, A, T)',function(e){return e.r.head;}]].concat(SEC_ORDER.map(function(k){ return [SECS[k].letter+' '+SECS[k].name,function(e){return e.r[k];}]; })).map(function(x){ return [x[0],avg(x[1])]; }));
    sum.push(['Responses',entries.length]);
    var qs=[['Question','Team average','Lowest','Highest']].concat(QS.map(function(q,i){ var v=entries.map(function(e){return e.r.answers[i]||0;}); return [q.code+' '+q.title,avg(function(e){return e.r.answers[i]||0;}),Math.min.apply(null,v),Math.max.apply(null,v)]; }));
    var h=['Survey code','Heart (P1-P8, C1-C4)','Head (C5-C8, A, T)','P','A','C','T'].concat(BLOCK_ORDER.map(function(k){return BLOCKS[k].name;})).concat(['Quadrant','Focus area','One-to-ones']).concat(QS.map(function(q){return q.code+' '+q.title;})).concat(['Comment']);
    var rows=[h].concat(entries.map(function(e){ return [code,e.r.heart,e.r.head,e.r.p,e.r.a,e.r.c,e.r.t].concat(BLOCK_ORDER.map(function(k){return (e.r.blocks||{})[k]||'';})).concat([e.r.zone?'Stalled':e.r.quadrant,e.r.focus,e.checkin||'']).concat(e.r.answers).concat([e.comment||'']); }));
    sheet.download('team-culture-'+code+'.xlsx',[{name:'Team summary',rows:sum},{name:'Questions',rows:qs},{name:'Responses',rows:rows}]);
  }

  function renderTeamResults(body){
    if(!S.adminFull){ body.appendChild(el('<p class="hint">Loading answers…</p>')); API.full(S.adminCode).then(function(f){ S.adminFull=f; render(); }).catch(function(e){ body.innerHTML='<div class="callout" role="alert">'+esc(e.message)+'</div>'; }); return; }
    var F=S.adminFull, info=F.state, entries=F.answers.map(entryOf), got=info.responses, fromOwner=false;
    var leader=F.leader?{r:score(F.leader)}:null, base=F.base?score(F.base):null, held=got-entries.length;
    var top=el('<div class="acct-head noprint" style="margin-bottom:6px"><div><button class="btn btn-ghost" id="bk">← Your account</button> <span class="hint" style="margin-left:8px">Survey code <strong>'+esc(S.adminCode)+'</strong> · '+got+' response'+(got===1?'':'s')+'</span></div><div class="acct-actions">'+'<button class="btn btn-ghost" id="ld">'+(leader?'Retake as the leader':'Answer as the leader')+'</button>'+(entries.length<MIN_TEAM?'':'<button class="btn btn-ghost" id="pr">Print or save as PDF</button><button class="btn btn-ghost" id="cv">Export spreadsheet</button>')+'</div></div>');
    var ldb=top.querySelector('#ld'); if(ldb) ldb.onclick=function(){ API.codeInfo(S.adminCode).then(function(i){ startLeader(S.adminCode,i.label,i.leaderFirst); }); };
    top.querySelector('#bk').onclick=function(){ S.adminCodes=null; S.adminCode=null; go('account'); };
    if(entries.length>=MIN_TEAM){ top.querySelector('#pr').onclick=function(){ window.print(); }; top.querySelector('#cv').onclick=function(){ exportTeam(entries,S.adminCode); }; }
    body.appendChild(top);
    body.appendChild(el('<h2 style="font-size:20px;font-weight:800;margin:10px 0 0">'+esc(info.label)+'</h2>'));
    if(entries.length<MIN_TEAM){ body.appendChild(el('<div class="callout" style="margin-top:12px"><b>Results appear once '+MIN_TEAM+' people have responded.</b> '+got+' of '+MIN_TEAM+' so far. Until then nothing is shown about individual answers, so everyone can answer candidly.</div>')); return; }
    if(held>0) body.appendChild(el('<div class="callout noprint" style="margin-top:12px"><b>Showing '+entries.length+' of '+got+' answers.</b> New ones appear 3 at a time while the survey is open, so no one can be picked out. Close it to see them all.</div>'));
    var agg=aggregate(entries);
    var mine=base||(leader?leader.r:null);   // "My result": the saved result chosen when the code was made, else the leader's own answers
    renderReport(body,agg,{team:{n:agg.n,points:agg.points,range:agg.range,qstats:agg.qstats,earlier:F.earlier,hhRange:agg.hhRange,blockRange:agg.blockRange},you:mine,leader:true,myLabel:'My result',leaderMissing:!mine});
    renderTeamExtras(body,agg,entries,leader);
    body.appendChild(el('<div class="section-h">Individual responses</div>'));
    entries.forEach(function(e){
      var r=e.r;
      var card=el('<div class="rcard"><div class="rrow nohover" style="margin:0;border:none;padding:0;cursor:default"><div><div style="font-weight:700">Anonymous</div></div><div class="acct-actions" style="align-items:center">'+pillFor(r)+'<button class="btn btn-ghost" data-a="tog" style="padding:7px 12px;font-size:12px">View detail</button></div></div>'+
        '<div class="chips">'+SEC_ORDER.map(function(k){return '<span style="color:'+SECS[k].dark+';background:'+SECS[k].wash+'">'+SECS[k].letter+' '+r[k].toFixed(1)+'</span>';}).join('')+'<span style="color:#5B6570;background:#F4F1EA">Heart '+r.heart.toFixed(1)+' · Head '+r.head.toFixed(1)+'</span></div>'+
        (e.comment?'<div class="cm"><b>Comment</b><p>'+esc(e.comment)+'</p></div>':'')+'<div class="detail" style="display:none"></div></div>');
      card.querySelector('[data-a=tog]').onclick=function(){ var d=card.querySelector('.detail'), open=d.style.display==='none';
        if(open&&!d.innerHTML){ d.innerHTML='<table class="qt-table">'+QS.map(function(q,i){ var v=r.answers[i]||0, s=SECS[q.s]; return '<tr><td style="color:'+s.dark+'">'+s.letter+'</td><td>'+esc(q.title)+'</td><td class="bar"><i style="width:'+(v/5*100)+'%;background:'+s.color+'"></i></td><td><b>'+v+'</b></td></tr>'; }).join('')+'</table>'; }
        d.style.display=open?'':'none'; this.textContent=open?'Hide detail':'View detail'; };
      body.appendChild(card);
    });
  }

  /* ─── BOOT ─────────────────────────────────────────────────────── */
  auth.onChange(function(u){
    S.rows=null; S.adminCodes=null; S.adminCode=null; S.adminFull=null;
    if(S.screen==='password') return;   // it moves on by itself
    if(!u && ['account','report','teamResults'].indexOf(S.screen)>=0) S.screen='intro';
    else if(u && S.screen==='adminAuth') S.screen='account';
    var en=S.entry;
    if(u && S.screen==='results' && en && !en.saved && !en.leader){ API.saveResult(en).then(function(){ en.saved=true; S.rows=null; render(); },render); return; }
    render();
  });
  function useCodeInfo(info){ S.code=info.code; S.label=info.label; S.leaderFirst=info.leaderFirst||''; S.orgName=info.orgName||''; S.codeClosed=!!info.closed; }
  var urlCode=nc(qsParam('code')), me=auth.current();
  S.inviteToken=qsParam('t'); S.newTeam=qsParam('team');
  if(qsParam('k')){
    var toPortal=qsParam('next')==='portal';
    S.link={ token:qsParam('k'), type:qsParam('kt')==='recovery'?'recovery':'invite', next:function(){ if(toPortal){ window.location.replace(PORTAL); return; } window.history.replaceState(null,'','/checks'); afterSignIn(); } };
    S.screen='password';
  } else if(urlCode){
    /* a team invitation goes straight to the first question; only a closed or unknown code shows the front page */
    if(S.code!==urlCode){ S.answers=blank(); S.comment=''; S.checkin=''; }
    S.asLeader=false; S.screen='loading';
    API.codeInfo(urlCode).then(function(info){ useCodeInfo(info); S.codeError=''; saveDraft();
        if(info.closed) S.screen='intro'; else { var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; S.screen='survey'; }
        render(); })
      .catch(function(){ S.code=''; S.label=''; S.codeError='x'; S.screen='intro'; render(); });
  } else {
    if(S.code) API.codeInfo(S.code).then(function(info){ useCodeInfo(info); render(); }).catch(function(){ S.code=''; S.label=''; render(); });
    if(qsParam('results')&&me){ S.adminCode=nc(qsParam('results')); S.screen='teamResults'; }
    else if(S.newTeam||qsParam('account')||qsParam('results')) S.screen=me?'account':'adminAuth';
  }
  render();
  if(S.newTeam&&me) setTimeout(function(){ var b=root.querySelector('.share-box'); if(b) b.scrollIntoView({block:'start'}); },900);
}
