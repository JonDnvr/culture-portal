// The screens of the Team Culture Check: take it yourself, or run it for a team. The same screens draw the current
// survey (cultureSurvey.js: the six Cs and PACT) and the original one (teamSurvey.js: PACT), which /checks?check=team
// still opens. A survey says its kind, questions, scoring and texts. Where answers are kept: the 2027-01-06 migration.
import { supabase, rpc } from './client.js';
import { forgetKept, savedFromKept } from './kept.js';
import { inviteForm } from './invite.js';
import { MINE } from './nav.js';
import { inviteTitle } from './surveys.js';
import { auth, authPanel, choosePassword, el, esc, invitePanel, modal, nextBoxes, sheet, frame, offerBox, debriefLink, optinBox, countCompletion, PORTAL, CHECK_URL } from './core.js';
import { CHECK_PAGES } from '../lib/checkPages.js';
import { comparePanel } from './compare.js';
import { matrixSVG as drawMatrix } from './matrix.js';
import { cultureRadar } from './cultureRadar.js';
import { SECS, SEC_ORDER, COMMENT_MAX, BLOCKS, BLOCK_ORDER } from './questions.js';
import { TEAM_SURVEY, avg, band, mean, BAND_COLOR } from './teamSurvey.js';
import { SMALL_NOTE } from '../lib/smallNote.js';
import { CS } from './cultureQuestions.js';
import { startsAtQuestions, RUNNER } from './direct.js';
import { PACT_ORDER } from './cultureSurvey.js';

export function start(root, def = TEAM_SURVEY) {
  var QS=def.QS, qIndex=def.qIndex, QUAD=def.QUAD, STALL=def.STALL, FOCUS=def.FOCUS, ADVICE=def.ADVICE, score=def.score, aggregate=def.aggregate;
  var culture=def.kind==='culture';
  function getSummary(r, extra){ return Promise.resolve(def.withTeamNote(def.summary(r),r,extra)); }

  /* ─── HELPERS ──────────────────────────────────────────────────── */
  function nc(c){ return String(c||'').trim().toLowerCase().replace(/[^a-z0-9_]+/g,'-').replace(/^-+|-+$/g,''); }
  function pageUrl(){ return window.location.origin+CHECK_URL[def.kind]; }
  function fmtDate(ts){ try{ return new Date(ts).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}); }catch(e){ return ''; } }
  function qsParam(k){ try{ return new URLSearchParams(window.location.search).get(k)||''; }catch(e){ return ''; } }

  /* ─── API ──────────────────────────────────────────────────────────
     Your own results are rows only you can read. A team's answers come only from functions that hold them back until
     3 people have answered. */
  var entryOf=function(x){ return { r:score(x.answers), comment:x.comment||'', checkin:x.checkin||'' }; };
  var codeRow=function(s){ return Object.assign({},s,{count:s.responses}); };
  var API = {
    current:function(){ return auth.current(); },
    saveResult:function(en){ if(savedFromKept(en.ts)) return Promise.resolve(); return supabase.from('check_results').insert({kind:def.kind,answers:en.r.answers,comment:en.comment||''}).then(function(x){ if(x.error) throw new Error('Your result could not be saved. Try again.'); forgetKept(en.ts,auth.current()&&auth.current().email); }); },
    deleteResult:function(id){ return supabase.from('check_results').delete().eq('id',id).then(function(x){ if(x.error) throw new Error(x.error.message); }); },
    loadResults:function(){ if(!auth.current()) return Promise.resolve([]); return supabase.from('check_results').select('*').eq('kind',def.kind).order('taken_at',{ascending:false}).then(function(x){ if(x.error) throw new Error(x.error.message); return x.data.map(function(d){ return Object.assign(entryOf(d),{id:d.id,ts:d.taken_at}); }); }); },
    listCodes:function(){ return rpc('my_checks',{p_kind:def.kind}).then(function(l){ return l.map(codeRow); }); },
    addCode:function(label,code,base,team){ return rpc('check_create',{p_label:label,p_code:code,p_base:base?base.r.answers:null,p_team:team||null,p_kind:def.kind}).then(function(s){ return s.code; }); },
    removeCode:function(code){ return rpc('check_remove',{p_code:code}); },
    share:function(code,team){ return rpc('check_share',{p_code:code,p_team:team||null}); },
    carry:function(code){ return rpc('check_carry',{p_code:code}); },
    addTeam:function(org){ return supabase.from('teams').insert({org_id:org,name:'Our team',created_by:auth.current().id}).select('id').single().then(function(x){ if(x.error) throw new Error('Your team couldn\u2019t be made. Add one in the portal, then try again.'); return x.data; }); },
    full:function(code){ return rpc('check_full',{p_code:code}); },
    codeInfo:function(code){ return rpc('check_info',{p_code:nc(code)}).then(function(i){ if(!i) throw new Error('That survey code was not found. Check it with '+RUNNER+'.');
      if(i.kind!==def.kind){ var t=nc(qsParam('code'))===i.code?qsParam('t'):''; window.location.replace(CHECK_URL[i.kind]+'&code='+encodeURIComponent(i.code)+(t?'&t='+encodeURIComponent(t):'')); return new Promise(function(){}); }
      return {code:i.code,label:i.label,leaderFirst:i.leader,member:!!i.member,small:!!i.small,closed:i.closed,orgName:i.orgName}; }); },
    submit:function(code,en,token){ return rpc('check_submit',{p_code:code,p_answers:en.r.answers,p_comment:en.comment,p_checkin:en.checkin,p_token:token||null}); },
    submitLeader:function(code,en){ return rpc('check_lead_answers',{p_code:code,p_answers:en.r.answers}); },
    // Leaders and admins may run one for any team they see, a member for the teams they are on.
    teams:function(){ var o=auth.current()&&auth.current().org; if(!o) return Promise.resolve([]); var lead=['leader','admin','champion','owner'].indexOf(o.role)>=0; return Promise.all([supabase.from('teams').select('id, name, is_example').eq('org_id',o.id).eq('archived',false).order('name'), lead?null:rpc('my_teams',{p_org:o.id})]).then(function(x){ var all=x[0].data||[]; return lead?all:all.filter(function(t){ return (x[1]||[]).indexOf(t.id)>=0; }); }); }
  };

  /* ─── STATE ────────────────────────────────────────────────────── */
  var DRAFT_KEY=def.draftKey;
  function blank(){ return new Array(QS.length).fill(0); }
  function loadDraft(){ try{ var d=JSON.parse(sessionStorage.getItem(DRAFT_KEY)); if(d&&d.answers&&d.answers.length===QS.length) return d; }catch(e){} return {answers:blank(),comment:'',code:'',label:'',checkin:'',asLeader:false,leaderFirst:'',runnerMember:false}; }
  function saveDraft(){ try{ sessionStorage.setItem(DRAFT_KEY,JSON.stringify({answers:S.answers,comment:S.comment,code:S.code,label:S.label,checkin:S.checkin,asLeader:S.asLeader,leaderFirst:S.leaderFirst,runnerMember:S.runnerMember})); }catch(e){} }
  var D=loadDraft();
  var S = { screen:'intro', idx:0, answers:D.answers, comment:D.comment||'', code:D.code, label:D.label, checkin:D.checkin||'', asLeader:!!D.asLeader, leaderFirst:D.leaderFirst||'', runnerMember:!!D.runnerMember, codeClosed:false, codeError:'',
            entry:null, submitError:'', inviteToken:'', shareCode:'', newTeam:'', orgName:'', authMode:'create', showSignIn:false, viewRow:null, rows:null,
            adminCode:null, adminCodes:null, adminFull:null, confirmDel:null };
  var MIN_TEAM = 3;     // a team result appears once this many team members have responded
  /* A regular member can run a survey for their team. Their own screens then don't call them the leader. */
  function memberRun(){ var a=API.current(); return !!(a&&a.org&&a.org.role==='member'); }
  var CHECKINS = [['none','None'],['1','1'],['2-3','2 to 3'],['4+','4 or more']];
  function startLeader(code,label,first){ S.code=code; S.label=label; S.leaderFirst=first||''; S.asLeader=true; S.answers=blank(); S.comment=''; S.checkin=''; S.idx=0; S.entry=null; saveDraft(); go('survey'); }
  function resetSurvey(keepCode){
    S.answers=blank(); S.comment=''; S.checkin=''; S.asLeader=false; S.idx=0; S.entry=null; S.fromHistory=false;
    if(!keepCode){ S.code=''; S.label=''; S.codeClosed=false; S.codeError=''; }
    saveDraft();
  }

  /* ─── MATRIX (Heart horizontal, Head vertical) ─────────────────── */
  function matrixSVG(points,avgPt,activeQuad,zoneOn,youPt,earlier){ return drawMatrix(QUAD,esc,points,avgPt,activeQuad,zoneOn,youPt,earlier,def.matrixLabels); }

  /* Legend under a plot: items are [color, label]; color 'small' draws the small individual dot. */
  function legendHtml(items){ return '<div class="radar-legend">'+items.map(function(x){ return '<span><i class="lg-dot'+(x[0]==='small'?' sm':x[0]==='hollow'?' hollow':'')+'"'+((x[0]==='small'||x[0]==='hollow')?'':' style="background:'+x[0]+'"')+'></i>'+esc(x[1])+'</span>'; }).join('')+'</div>'; }
  function spreadBar(sd){ return '<span class="var-track"><i style="width:'+Math.min(100,Math.round(sd/1.6*100))+'%"></i></span>'+sd.toFixed(1); }

  /* ─── SHELL / ROUTER ───────────────────────────────────────────── */
  function shell(){
    var landing=S.screen==='intro';
    // Someone answering another person's survey by code sees only the simple header.
    var answering=!!S.code&&!S.asLeader&&!S.fromHistory&&['loading','intro','survey','done','results','failed'].indexOf(S.screen)>=0;
    return frame(root,{ here:def.kind, title:'Team Culture Check', landing:landing, keep:S.screen==='results'?keepEntry:null, answering:answering,
      sub:landing?def.sub:'' });
  }
  function go(screen){ S.screen=screen; render(); }
  function render(){
    var f=shell(), body=f.body, sc=S.screen;
    if(sc==='intro') renderIntro(f.panel,f.more);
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
  /* After signing in: My surveys, unless this address asked for a particular survey or team. */
  function afterSignIn(){ if(!qsParam('results')&&!qsParam('team')){ window.location.assign(MINE); return; } S.rows=null; S.adminCodes=null; go('account'); }
  /* a result taken before there was an account, held for whoever confirms the email */
  function keepEntry(){ var en=S.entry; return en&&!en.leader?{id:en.ts,kind:def.kind,answers:en.r.answers,comment:en.comment}:null; }
  function backBtn(label,fn){ var b=el('<button class="btn btn-ghost" style="margin-bottom:16px">← '+esc(label)+'</button>'); b.onclick=fn; return b; }

  /* ─── INTRO ────────────────────────────────────────────────────── */
  /* The four kinds of team where they sit: Heart across, Head up. */
  function matrixFigure(){
    var four='<div class="four">';
    ['Mercenary','Elite','Decline','Soulful'].forEach(function(n){ var q=QUAD[n], hi=n==='Elite';
      four+='<div class="qcell" style="background:'+(hi?q.fill:q.light)+';color:'+(hi?'#fff':q.ink)+(q.pale?';border:1px solid #EBD3D3':'')+'"><h3>'+n+'</h3><p style="'+(hi?'':'color:#5B6570')+'">'+q.tag+'</p></div>'; });
    return '<div class="quad"><span class="quad-y">Head →</span>'+four+'</div><span class="quad-x">Heart →</span></div>';
  }
  /* body is the panel that starts the check; more is what the check is about */
  function renderIntro(body,more){
    var started = S.answers.some(function(v){return v>0;});
    more.appendChild(el('<h2 class="hlg-youget">What it shows</h2>'));
    more.appendChild(el(matrixFigure()));
    more.appendChild(el('<p class="lede">'+def.lede+'</p>'));
    var row=el('<div class="startrow"><button class="btn hlg-gold" id="go">'+(started?'Continue your check':'Start your check')+'</button><p>24 questions · about 8 minutes · no sign-in needed</p></div>');
    row.querySelector('#go').onclick=function(){ var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; saveDraft(); go('survey'); };
    if(S.codeError){ body.appendChild(el('<div class="callout"><b>That survey code was not found.</b> Check the link or code with '+RUNNER+'. You can still take the check on your own.</div>')); }
    else if(S.code && S.codeClosed){
      body.appendChild(el('<div class="callout"><b>This survey code is closed.</b> '+(S.runnerMember?'The person running this survey':'Your team leader')+' has stopped collecting responses for <b>'+esc(S.label||S.code)+'</b>, so a team survey cannot be started from it. Check with '+(S.runnerMember?'them':'your team leader')+' if you think this is a mistake.</div>'));
      var cr=el('<div class="closed-opts"><div class="closed-opt"><button class="btn btn-p" disabled>Start Team Survey</button><span>Not available: this code is closed.</span></div><div class="closed-opt"><button class="btn btn-p" id="sp">Start Personal Survey</button><span>Take the check on your own. You see your own results; nothing is added to the team.</span></div></div>');
      cr.querySelector('#sp').onclick=function(){ S.code=''; S.label=''; S.codeClosed=false; S.codeError=''; S.inviteToken=''; var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; saveDraft(); go('survey'); };
      body.appendChild(cr);
    }
    else if(S.code){ body.appendChild(el('<div class="callout">You are taking this for <b>'+esc(S.label||S.code)+'</b>. Your answers are added to the team result without your name.'+(S.orgName?' Combined scores also show in the '+esc(S.orgName)+' Culture Portal.':'')+(S.smallTeam?' '+SMALL_NOTE:'')+'</div>')); }
    if(!S.codeClosed) body.appendChild(row);
    body.appendChild(el('<p class="axis-note">Score the team, not yourself alone. If you are the only person showing up this way, score it lower.</p>'));

    var acc=API.current();
    if(acc){
      var m=el('<div class="meta"><span>Signed in as '+esc(acc.email)+'.</span><button class="btn-link" id="myacct">Go to your account</button>'+'</div>');
      m.querySelector('#myacct').onclick=function(){ window.location.assign(MINE); };
      body.appendChild(m);
    } else {
      var m2=el('<div class="meta"><span>Taken this before?</span><button class="btn-link" id="si">Sign in to see your saved results</button></div>');
      m2.querySelector('#si').onclick=function(){ S.showSignIn=!S.showSignIn; if(S.authMode==='create') S.authMode='signin'; render(); };
      body.appendChild(m2);
      if(S.showSignIn){
        var box=el('<div class="save-box authbox"></div>'), host=el('<div></div>'); box.appendChild(host);
        authPanel(host,{ check:def.kind, modes:['signin','reset'], mode:'signin', onDone:function(){ afterSignIn(); } });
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
      var c=kin.value.trim(); if(!c){ kmsg.innerHTML='<div class="err-msg">Enter the survey code from the person running the survey.</div>'; return; }
      kmsg.textContent='Checking…';
      API.codeInfo(c).then(function(info){
        S.code=info.code; S.label=info.label; S.leaderFirst=info.leaderFirst||''; S.orgName=info.orgName||''; S.asLeader=false; S.runnerMember=!!info.member; S.smallTeam=!!info.small; S.codeClosed=!!info.closed; S.codeError=''; saveDraft();
        if(info.closed){ render(); return; }
        var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; go('survey');
      }).catch(function(e){ kmsg.innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
    }
    cb.querySelector('#k_go').onclick=useCode; kin.onkeydown=function(e){ if(e.key==='Enter') useCode(); };
    body.appendChild(cb);
  }

  /* ─── SURVEY ───────────────────────────────────────────────────── */
  function renderSurvey(body){
    var q=QS[S.idx], sec=def.dim(def.groupOf(q)), total=QS.length;
    var done=S.answers.filter(function(v){return v>0;}).length;
    var bar='';
    var seq=[]; QS.forEach(function(x){ if(seq.indexOf(def.groupOf(x))<0) seq.push(def.groupOf(x)); });
    seq.forEach(function(k){ var idxs=[]; QS.forEach(function(x,i){ if(def.groupOf(x)===k) idxs.push(i); });
      var n=idxs.filter(function(i){return S.answers[i]>0;}).length;
      bar+='<div class="prog-seg" style="flex:'+idxs.length+' 1 0"><i style="width:'+Math.round(n/idxs.length*100)+'%;background:'+def.dim(k).color+'"></i></div>'; });
    body.appendChild(el('<div class="prog-wrap"><div class="prog-top"><span>Question '+(S.idx+1)+' of '+total+(S.label?' · '+esc(S.label):'')+'</span><span>'+done+' answered</span></div><div class="prog-bar">'+bar+'</div></div>'));
    if(S.idx===0 && S.code && !S.asLeader) body.appendChild(el('<p class="hint" style="margin:10px 0 0">You are taking this for <b>'+esc(S.label||S.code)+'</b>. Your answers are added to the team result without your name.'+(S.orgName?' Combined scores also show in the '+esc(S.orgName)+' Culture Portal.':'')+(S.smallTeam?' '+SMALL_NOTE:'')+'</p>'));
    body.appendChild(el('<p class="hint" style="margin:10px 0 0">'+(S.asLeader?'You are '+(memberRun()?'giving your own view, as '+RUNNER:'answering as the leader')+'. For the Heart questions, pick the answer you think most of your team would choose. For the Head questions, pick the answer closest to how you see the team working. Choose 2 or 4 if you are between answers. Your answers never count toward the team result.':'Thinking about the last three months, pick the answer closest to your experience of our team. Choose 2 or 4 if you are between answers.')+'</p>'));
    body.appendChild(el('<div class="q-num">Question '+(S.idx+1)+'</div>'));
    body.appendChild(el('<div class="q-text">'+esc(q.t)+'</div>'));
    if(S.asLeader) body.appendChild(el('<p class="hint" style="margin:-4px 0 8px">'+(def.isHeart(q)?'Pick the answer you think most of your team would choose.':'Pick the answer closest to how you see the team working.')+'</p>'));
    var row='<div class="scale-row" role="group" aria-label="Rating from 1 to 5">';
    for(var v=1;v<=5;v++){ var sel=S.answers[S.idx]===v;
      row+='<button class="sbtn'+(sel?' sel':'')+'" data-v="'+v+'" aria-pressed="'+sel+'" style="'+(sel?'background:'+sec.color+';border-color:'+sec.color:'')+'">'+v+'</button>'; }
    body.appendChild(el(row+'</div>'));
    body.appendChild(el('<div class="anchors"><div><b>1</b> '+esc(q.a1)+'</div><div><b>3</b> '+esc(q.a3)+'</div><div><b>5</b> '+esc(q.a5)+'</div></div>'));
    body.appendChild(el('<div class="hint">2 and 4 are the in-between points. Tip: press 1–5 on your keyboard.</div>'));

    if(S.idx===total-1){
      if(S.code && !S.asLeader && !S.runnerMember){
        var ck=el('<div class="fg" style="margin-top:20px"><label>In the last month, how many one-to-ones did you have with '+esc(S.leaderFirst||'the team leader')+'? <span style="color:#9AA3AB;font-weight:400">(optional, not scored)</span></label><div class="checkin">'+CHECKINS.map(function(c){ return '<button type="button" class="chk'+(S.checkin===c[0]?' sel':'')+'" data-c="'+c[0]+'">'+c[1]+'</button>'; }).join('')+'</div></div>');
        ck.querySelectorAll('.chk').forEach(function(b){ b.onclick=function(){ S.checkin=(S.checkin===b.getAttribute('data-c'))?'':b.getAttribute('data-c'); saveDraft(); render(); }; });
        body.appendChild(ck);
      }
      var cb=el('<div class="fg" style="margin-top:20px"><label for="cm">Any final comments? <span style="color:#9AA3AB;font-weight:400">(optional, '+COMMENT_MAX+' characters)</span></label><textarea id="cm" maxlength="'+COMMENT_MAX+'" rows="4" placeholder="Anything you want '+(S.code?(S.runnerMember?RUNNER:'your team leader'):'to remember')+' to know about where your team stands?"></textarea><div class="count"><span id="cc">0</span> / '+COMMENT_MAX+'</div></div>');
      var ta=cb.querySelector('textarea'); ta.value=S.comment||''; cb.querySelector('#cc').textContent=ta.value.length;
      ta.oninput=function(){ S.comment=ta.value; cb.querySelector('#cc').textContent=ta.value.length; saveDraft(); };
      body.appendChild(cb);
    }

    var last=S.idx===total-1, allDone=S.answers.every(function(v){return v>0;});
    if(last&&S.code&&!S.asLeader) body.appendChild(el('<p class="hint" style="margin:14px 0 0">'+esc(S.leaderFirst||(S.runnerMember?'The person running this survey':'Your team leader'))+(S.smallTeam?' sees answers without names. '+SMALL_NOTE:' sees answers only once 3 people respond, without names.')+' Your comment is shown word for word. You can go back to change any answer.</p>'));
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
    var entry={ ts:Date.now(), r:r, comment:(S.comment||'').trim(), code:S.code||'', label:S.label||'', leader:!!S.asLeader, checkin:S.asLeader||S.runnerMember?'':(S.code?S.checkin||'':'') };
    entry.respondent=!!entry.code&&!entry.leader;   // answered someone else's survey
    S.entry=entry; S.submitError=''; S.screen='loading'; render();
    var team=entry.leader?API.submitLeader(entry.code,entry):entry.code?API.submit(entry.code,entry,S.inviteToken):Promise.resolve();
    team.then(function(){
      // Your own copy. It isn't marked with the team, so the two can't be matched by name.
      return acc&&!entry.leader?API.saveResult(entry).then(function(){ entry.saved=true; },function(){}):null;
    }).then(function(){
      try{ sessionStorage.removeItem(DRAFT_KEY); }catch(e){}
      S.rows=null; S.adminFull=null; S.answers=blank(); S.comment=''; S.checkin=''; S.asLeader=false; S.inviteToken=''; if(!entry.respondent) countCompletion(def.kind); go(entry.code&&!entry.leader?'done':'results');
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
    body.appendChild(el('<p class="hint" style="margin:0 0 6px">'+(team&&opts.leaderMissing?'Choose a saved result when you create the code, or '+(memberRun()?'add your own view':'answer as the leader')+', and your result is plotted here next to the team. ':'')+(team&&opts.team.earlier&&opts.team.earlier.length?'Hollow dots are the averages of your earlier team surveys. ':'')+'The dividing lines sit at 3.5 on each axis; the dashed box is the Stalled zone (2.0 to 3.5 on both axes).</p>'));

    var secStats=[];
    var ctx={body:body,r:r,opts:opts,team:team,you:you,YL:YL,OL:OL};
    if(culture) renderCs(ctx,secStats);
    else {
      renderHeartHead(body,r,opts);
      body.appendChild(el('<div class="section-h">PACT scores'+(team?(you?' ('+YL.toLowerCase()+' and '+OL+')':' (team average and range)'):' and ranges')+'</div>'));
      SEC_ORDER.forEach(function(k){
        var s=SECS[k], idxs=indexes(function(q){return q.s===k;});
        if(!team) addStats(secStats,r,k,idxs);
        var heartTag=function(qd){ return (qd.s==='p'||qd.s==='c')?' <span class="blktag" style="background:'+s.wash+';color:'+s.dark+'">'+(qd.s==='p'||qd.blk==='care'?'<span class="heart-g">\u2665</span> ':'')+esc(BLOCKS[qd.blk].name.replace('Coaching ',''))+'</span>':''; };
        scoreRow(ctx,{k:k,idxs:idxs,color:s.color,tag:heartTag,name:'<span style="color:'+s.color+'">'+s.letter+'</span> \u00B7 '+s.name+(s.axisLabel?' <span style="color:#9AA3AB;font-weight:500">('+s.axisLabel+')</span>':'')});
      });
      body.appendChild(sectionHint(team,opts));
      renderBlocks(body,r,opts);
    }
    if(!team && secStats.length>1){
      var top2=secStats.slice().sort(function(a,b){return b.sd-a.sd;}).slice(0,2);
      body.appendChild(el('<div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Most variation in your answers:</b> '+top2.map(function(x){return def.dimLabel(x.k)+' (items '+x.rg[0]+'\u2013'+x.rg[1]+')';}).join(' and ')+'. Strengths and gaps sit side by side there; open those sections to see which items pull the score up or down.</div>'));
    }

    body.appendChild(el('<div class="section-h">What this typically feels like</div>'));
    var bl=(r.zone?STALL.bullets:(r.quadrant==='Elite'&&r.focus==='Sustain'?q.bulletsSustain:q.bullets));
    body.appendChild(el('<ul class="sym" data-sym>'+bl.map(function(b){return '<li>'+esc(b)+'</li>';}).join('')+'</ul>'));

    body.appendChild(el('<div class="section-h">Where to focus first</div>'));
    r.lowest.forEach(function(l){
      body.appendChild(el('<div class="focus-card" style="border-left-color:'+def.dim(l.k).color+'"><h4>'+def.dimLabel(l.k)+': '+l.v.toFixed(1)+'</h4><p>'+esc(ADVICE[l.k])+'</p></div>')); });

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

  /* ─── SCORE BARS ───────────────────────────────────────────────── */
  function indexes(pick){ return QS.map(function(_,i){return i;}).filter(function(i){return pick(QS[i]);}); }
  /* how far one person's own answers spread inside a section */
  function addStats(list,r,k,idxs){
    var own=idxs.map(function(i){return r.answers[i]||0;}).filter(Boolean); if(!own.length) return;
    var m=mean(own); list.push({k:k,sd:Math.sqrt(mean(own.map(function(x){return (x-m)*(x-m);}))),rg:[Math.min.apply(null,own),Math.max.apply(null,own)]});
  }
  /* one score with its range; it opens onto its questions. o: { k, idxs, name (html), color, tag(question) } */
  function scoreRow(ctx,o){
    var body=ctx.body, r=ctx.r, opts=ctx.opts, team=ctx.team, you=ctx.you, YL=ctx.YL, OL=ctx.OL, k=o.k, idxs=o.idxs;
    var v=r[k], b=band(v);
    var own=idxs.map(function(i){return r.answers[i]||0;}).filter(Boolean);
    var rg = team ? opts.team.range[k] : (own.length?[Math.min.apply(null,own),Math.max.apply(null,own)]:null), rng='';
    if(rg){ rng='<span class="rng" style="left:'+(((rg[0]-0.5)/5)*100)+'%;width:'+Math.max(1.5,((rg[1]-rg[0]+1)/5)*100)+'%"></span>'; }
    var qlink=function(i){ return '<button type="button" class="q-link" data-q="'+i+'">'+esc(QS[i].title)+'</button>'; };
    var rows= team
      ? '<tr><th>Question</th><th>'+YL+'</th><th>'+OL+'</th><th>Range</th><th>Variation</th></tr>'+idxs.map(function(i){ var qd=QS[i], st=opts.team.qstats[i], yv=you?(you.answers[i]||0):0, d=yv?st.avg-yv:0, col=Math.abs(d)<1?'':d<0?'#B3261E':'#2C6B3C';
          return '<tr class="'+(opts.team.gapIdx.indexOf(i)>=0?'var-hi':'')+'"><td>'+qlink(i)+o.tag(qd)+'</td><td><b>'+(yv||'—')+'</b></td><td><b style="color:'+col+'">'+st.avg.toFixed(1)+'</b></td><td style="color:#9AA3AB">'+st.min+'\u2013'+st.max+'</td><td>'+spreadBar(st.sd)+'</td></tr>'; }).join('')
      : idxs.map(function(i){ var qd=QS[i], sc=r.answers[i]||0;
          return '<tr><td>'+qlink(i)+o.tag(qd)+'</td><td class="bar"><i style="width:'+(sc/5*100)+'%;background:'+o.color+'"></i></td><td><b>'+sc+'</b></td></tr>'; }).join('');
    var row=el('<div class="rbar-row"><button type="button" class="rbar-head" aria-expanded="false"><span class="rbar-top"><span class="rbar-name"><span class="chev">\u25B8</span> '+o.name+'</span><span class="rbar-right"><span class="rbar-val" style="color:'+BAND_COLOR[b]+'">'+(you?YL+' '+you[k].toFixed(1)+' \u00B7 '+OL+' ':'')+v.toFixed(1)+' \u00B7 '+b+(rg?' <span style="color:#9AA3AB;font-weight:500;text-transform:none">'+(team?'range ':'item range ')+rg[0].toFixed(1)+'\u2013'+rg[1].toFixed(1)+'</span>':'')+'</span><span class="rbar-toggle">View questions</span></span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+Math.round(v/5*100)+'%;background:'+o.color+'"></span>'+rng+'</span></button><div class="rbar-q" hidden><table class="qt-table'+(team?' cmp-table':'')+'">'+rows+'</table></div></div>');
    var hd=row.querySelector('.rbar-head'), pn=row.querySelector('.rbar-q');
    row.querySelectorAll('.q-link').forEach(function(bn){ bn.onclick=function(e){ e.stopPropagation(); qPopup(+bn.getAttribute('data-q')); }; });
    hd.onclick=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide questions':'View questions'; };
    body.appendChild(row);
  }
  function sectionHint(team,opts){ return el('<p class="hint" style="margin:-4px 0 6px">Select a section to see its questions'+(team?': the '+(opts.leader?(memberRun()?'your':'leader’s')+' answer, the team average':'your answer, the Others-Avg')+', the range, and the variation':' and your score')+'. The grey band shows the '+(team?'spread across responses':'spread of your own answers')+'. Select a question to read it with its 1, 3, and 5 answers.</p>'); }

  /* The six Cs, Heart then Head, and how the team lives them (PACT). */
  function renderCs(ctx,stats){
    var body=ctx.body, r=ctx.r, team=ctx.team;
    var none=function(){ return ''; };
    body.appendChild(el('<div class="section-h">The six Cs'+(team?(ctx.you?' ('+ctx.YL.toLowerCase()+' and '+ctx.OL+')':' (team average and range)'):' and ranges')+'</div>'));
    // The same names and colors as the matrix above: the leader in navy, the team average (or a result alone) in gold.
    var shapes=ctx.you?[{label:ctx.YL,of:ctx.you,color:'#1B3A5C'}]:[];
    shapes.push({label:team?(ctx.opts.leader?'Latest average':ctx.OL)+' ('+r.n+')':'You',of:r,color:'#A1742C'});
    var radar=cultureRadar(shapes,esc);
    body.appendChild(el('<div><div class="matrix-wrap">'+radar.html+'</div><p class="hint" style="margin:0 0 6px">'+radar.note+'</p></div>'));
    [['Heart','How it feels to be on this team',true,'#3A7242'],['Head','How the team gets things done',false,'#175A87']].forEach(function(g){
      var v=r[g[0].toLowerCase()], rg=team?ctx.opts.team.hhRange[g[0].toLowerCase()]:null;
      body.appendChild(el('<h3 class="hlg-group"><span style="color:'+g[3]+'">'+g[0]+' '+v.toFixed(1)+'</span> <span>'+g[1]+(rg?' · range '+rg[0].toFixed(1)+'\u2013'+rg[1].toFixed(1):'')+'</span></h3>'));
      CS.filter(function(c){return c.heart===g[2];}).forEach(function(c){
        var idxs=indexes(function(q){return q.c===c.key;});
        if(!team) addStats(stats,r,c.key,idxs);
        scoreRow(ctx,{k:c.key,idxs:idxs,color:c.color,tag:none,name:'<span style="color:'+c.dark+'">'+c.name+'</span> <span style="color:#9AA3AB;font-weight:500">'+esc(c.ask)+'</span>'});
      });
    });
    body.appendChild(sectionHint(team,ctx.opts));
    var d=r.heart-r.head;
    if(Math.abs(d)>=0.4) body.appendChild(el('<p class="res-para" style="margin:10px 0 4px">'+(d>0?'Heart is ahead of Head by '+d.toFixed(1)+'. Look at Cause, Craft, and Change first.':'Head is ahead of Heart by '+(-d).toFixed(1)+'. Look at Character, Connection, and Cheer first.')+'</p>'));
    body.appendChild(el('<div class="section-h">PACT: how you live it</div>'));
    PACT_ORDER.forEach(function(k){
      var s=SECS[k];
      scoreRow(ctx,{k:k,idxs:indexes(function(q){return q.pact===k;}),color:s.color,tag:none,name:'<span style="color:'+s.color+'">'+s.letter+'</span> \u00B7 '+s.name});
    });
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
    body.appendChild(el('<p class="hint" style="margin:6px 0 6px">Each block is the average of four questions: Connecting, Belonging, and Coaching Care make up Heart; Coaching Challenge, Accountability, and Transparency make up Head. The grey band shows the '+(team?'spread across responses':'spread of your own answers')+'.</p>'));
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
    var d=r.heart-r.head, gap=Math.abs(d).toFixed(1), txt;
    if(Math.abs(d)<0.4) txt=(r.heart>=3.5&&r.head>=3.5)?'Heart and Head are in balance, and both are strong. That is what high performance for the right reasons looks like: people care, and they hold each other to a high standard. Protect both as you grow.':(r.heart<3.5&&r.head<3.5)?'Heart and Head are in balance, but both have room to grow. Build them together: each one makes the other easier.':'Heart and Head are close to each other, with one just either side of the 3.5 line. A small step on the lower one puts you in a different place on the plot.';
    else if(d>0) txt='Heart is ahead of Head by '+gap+'. People care, and the discipline to turn that into results is the gap. Look at Accountability and Coaching Challenge first.';
    else txt='Head is ahead of Heart by '+gap+'. Results are being delivered, but the foundation under them is thin. Look at Connecting, Belonging, and Coaching Care first.';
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
      var kept=culture?QS[a4i].title:'A4';   // the current survey shows no question codes
      var row=hi&&ah?['Care high, '+kept+' high','Commitments are made and carried','Keep the rhythm']:hi?['Care high, '+kept+' low','Good conversations that don\’t stick','Track growth commitments in the weekly rhythm']:ah?['Care low, '+kept+' high','Tasks get done; people don\’t grow','Run the Growing step in every one-to-one']:['Both low','No development loop yet','Start with a weekly one-to-one'];
      body.appendChild(el('<div class="callout" style="margin-top:12px;background:#F4F1EA"><b>Handoff: Coaching Care and Commitments kept.</b> Coaching Care creates growth commitments; Accountability sustains them. Coaching Care '+care.toFixed(1)+', '+qLinkHtml(a4i)+(culture?'':' (A4)')+' '+a4.toFixed(1)+': <b>'+esc(row[0])+'</b>. '+esc(row[1])+'. Where to look: '+esc(row[2])+'.</div>'));
    }
  }
  /* Team results only: how the leader's own answers compare, and Heart and Head by one-to-one frequency. */
  function renderTeamExtras(body,agg,entries,leader){
    var mine=memberRun(), Who=mine?'You':'The leader', es_=mine?'':'s';
    if(leader){
      var lr=leader.r, rows=QS.map(function(q,i){ return {i:i,q:q,lv:lr.answers[i]||0,tv:agg.qstats[i].avg}; });
      var blind=rows.filter(function(x){return x.lv-x.tv>=1;}), unseen=rows.filter(function(x){return x.tv-x.lv>=1;});
      var li=function(l){ return '<ul style="margin:6px 0 0 18px">'+l.map(function(x){return '<li>'+qLinkHtml(x.i)+' ('+(mine?'you ':'leader ')+x.lv+', team '+x.tv.toFixed(1)+')</li>';}).join('')+'</ul>'; };
      body.appendChild(el('<div class="section-h">'+(mine?'Your':'Leader\’s')+' view and the team</div>'));
      var dirI=qIndex('A1'), dir=rows[dirI];
      body.appendChild(el('<div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>The clearest test: '+qLinkHtml(dirI)+(culture?'':' (A1)')+'.</b> '+Who+' answered '+dir.lv+'; the team averages '+dir.tv.toFixed(1)+'. '+(Math.abs(dir.lv-dir.tv)<1?'They see it the same way.':dir.lv>dir.tv?Who+' see'+es_+' more clarity than the team does.':'The team sees more clarity than '+(mine?'you do':'the leader does')+'.')+'</div>'));
      body.appendChild(el('<div class="two"><div class="callout"><b>Blind spots</b><br><span style="font-size:12px">'+Who+' score'+es_+' these a point or more above the team.</span>'+(blind.length?li(blind):'<p style="margin-top:6px">None.</p>')+'</div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Unseen strengths</b><br><span style="font-size:12px">'+Who+' score'+es_+' these a point or more below the team.</span>'+(unseen.length?li(unseen):'<p style="margin-top:6px">None.</p>')+'</div></div>'));
    }
    var groups=CHECKINS.map(function(c){ var es=entries.filter(function(e){return e.checkin===c[0];}); return {c:c,es:es}; });
    if(!mine && groups.some(function(g){return g.es.length;})){
      body.appendChild(el('<div class="section-h">One-to-ones with the leader</div>'));
      body.appendChild(el('<p class="hint" style="margin:0 0 8px">Heart and Head split by how many one-to-ones people had with the leader in the last month. It is the first lever to grow as a leader. Groups of one or two are small, so read them with care.</p>'));
      body.appendChild(el('<table class="qt-table cmp-table"><tr><th>One-to-ones</th><th>People</th><th>Heart</th><th>Head</th></tr>'+groups.map(function(g){ var n=g.es.length;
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
    var lead=S.leaderFirst||(S.runnerMember?'The person running this survey':'Your team leader');
    body.appendChild(el('<h2 style="font-size:24px;font-weight:800;margin-bottom:6px">Thank you</h2>'));
    body.appendChild(el('<p class="res-para">Your answers were added to <b>'+esc(en.label||en.code)+'</b> without your name. '+esc(lead)+(S.smallTeam?' sees results without names. '+SMALL_NOTE:' sees results once 3 people have answered.')+'</p>'));
    var mine=el('<p style="margin:0 0 6px"><button class="btn btn-ghost" id="mr">See your own result</button></p>');
    mine.querySelector('#mr').onclick=function(){ go('results'); };
    body.appendChild(mine);
    body.appendChild(el('<div class="section-h">See where you stand</div>'));
    var others=CHECK_PAGES.filter(function(c){ return c.kind!=='team'&&c.kind!=='culture'; }).map(function(c){ return '<a href="'+c.href+'">'+esc(c.name)+'</a>'; }).join(' · ');
    var offer=el('<div class="offers"><div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Team Culture Check</b><br><span style="font-size:13px">Twenty-four questions on heart and head. Run it for your whole team with a survey code.</span><p style="margin-top:8px"><button class="btn btn-p" id="own1">Start your own</button></p></div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Culture Portal</b><br><span style="font-size:13px">Turn your values into behaviors your team names, practices, and recognizes every week. Free for 30 days.</span><p style="margin-top:8px"><a class="btn btn-p" href="'+PORTAL+'start" style="text-decoration:none">Explore the portal</a></p></div></div>');
    offer.querySelector('#own1').onclick=function(){ resetSurvey(false); go('intro'); };
    body.appendChild(offer);
    body.appendChild(el('<p class="hint">Leadership checks: '+others+'</p>'));
  }

  /* ─── RESULTS SCREEN ───────────────────────────────────────────── */
  function renderResults(body){
    var en=S.entry; if(!en){ go('intro'); return; }
    if(S.fromHistory&&S.answers.some(function(v){return v>0;})){ var more=el('<p class="noprint" style="margin-bottom:16px"><button class="btn btn-ghost">Continue your half-finished check</button></p>'); more.querySelector('button').onclick=function(){ S.fromHistory=false; var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; go('survey'); }; body.appendChild(more); }
    if(en.leader){ body.appendChild(el('<div class="callout noprint" style="margin-bottom:16px">Your answers were saved as '+(memberRun()?'<b>your own view</b>':'the <b>leader’s view</b>')+' for <b>'+esc(en.label||en.code)+'</b>. They never count toward the team result; they appear as a separate dot on the team’s matrix, next to the team average.</div>')); }
    else if(en.code){ body.appendChild(el('<div class="callout noprint" style="margin-bottom:16px">Your answers were added to <b>'+esc(en.label||en.code)+'</b> without your name. '+(S.runnerMember?'The person running this survey':'Your team leader')+(S.smallTeam?' sees results without names. '+SMALL_NOTE:' sees results once 3 people have answered.')+'</div>')); }
    renderReport(body,en.r);
    body.appendChild(printBtn());
    nextBoxes(body,[en.leader?null:saveBox(en), en.respondent?null:offerBox({kind:def.kind,answers:en.leader?null:en.r.answers}), en.leader?null:inviteBox(en), optinBox(def.kind,{respondent:en.respondent})]);
    var again=el('<div class="noprint" style="margin-top:20px;text-align:center"><button class="btn-link">Retake the check</button></div>');
    again.querySelector('button').onclick=function(){ resetSurvey(false); go('intro'); };
    body.appendChild(again);
  }
  function inviteBox(en){
    var box=el('<div class="share-box"><h3>'+inviteTitle(def.kind)+'</h3></div>');
    inviteForm(box,{kind:def.kind,answers:en.r.answers,keep:keepEntry});
    return box;
  }

  /* ─── WHAT TO DO NEXT ──────────────────────────────────────────── */
  /* A team result: into the portal, a new one or theirs. */
  function teamNext(info){
    var acc=API.current(), o=acc.org, lead=!!o&&['leader','admin','champion','owner'].indexOf(o.role)>=0, build=lead||!acc.hasOrg, code=S.adminCode;
    var box=el('<div class="hlg-next noprint">'+(build?'<button class="btn btn-p">Build your culture from these results</button>':'')+debriefLink(build?'btn-ghost':'btn-p')+(build?'<p class="hint">'+(lead?'Shares the combined scores with your team in the '+esc(o.name)+' portal. Single answers and comments are never shared.':'Free for 30 days, no card. The combined scores show in your new portal.')+'</p>':'')+'<div class="msg"></div></div>');
    var btn=box.querySelector('button'); if(!btn) return box;
    var failed=function(e){ btn.disabled=false; setMsg(box.querySelector('.msg'),'err-msg',e.message); };
    var open=function(){ window.location.assign(PORTAL+'?open=culture'); };
    btn.onclick=function(){
      btn.disabled=true;
      if(!lead){ API.carry(code).then(function(){ window.location.assign(PORTAL+'start'); }).catch(failed); return; }
      API.teams().then(function(list){
        var teams=list.filter(function(t){ return !t.is_example; });
        if(teams.some(function(t){ return t.id===info.team; })) return open();
        if(teams.length>1){ btn.disabled=false; return shareWindow({code:code},teams,open); }
        return (teams.length?Promise.resolve(teams[0]):API.addTeam(o.id)).then(function(t){ return API.share(code,t.id); }).then(open);
      }).catch(failed);
    };
    return box;
  }

  function saveBox(en){
    var acc=API.current();
    if(acc){
      var saved=el('<div class="save-box noprint"><h3>Save your result</h3><div class="saved-note">'+(en.saved?'✓ Saved to your account ('+esc(acc.email)+').':'This result isn’t in your account yet.')+'</div></div>');
      var g=el(en.saved?'<a class="btn btn-ghost" style="margin-top:12px;text-decoration:none" href="/checks?account=1">My surveys</a>':'<button class="btn btn-p" style="margin-top:12px">Save it to your account</button>');
      if(!en.saved) g.onclick=function(){ API.saveResult(en).then(function(){ en.saved=true; S.rows=null; render(); }).catch(function(e){ g.textContent=e.message; }); };
      saved.appendChild(g); return saved;
    }
    var box=el('<div class="save-box noprint authbox"><h3>Save your result</h3><p>Free. Find it any time in My surveys.</p></div>');
    var host=el('<div></div>'); box.appendChild(host);
    authPanel(host,{
      check:def.kind, modes:['create','signin','reset'], mode:S.authMode, onMode:function(m){ S.authMode=m; },
      createLabel:'Create account and save', signinLabel:'Sign in and save', keep:keepEntry,
      onDone:function(){ S.rows=null; render(); }   // the sign-in listener below saves the result
    });
    return box;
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
      host.querySelector('#sg').onclick=function(){ modal('Sign in to run a team survey',function(b,close){ authPanel(b,{check:def.kind,modes:['signin','create','reset'],mode:'signin',keep:keepEntry,onDone:close}); }); };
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
      bsel.appendChild(el('<option value="">No saved result yet (you can '+(memberRun()?'add your own view':'answer as the leader')+' later)</option>'));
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
        body.appendChild(el('<div class="delta-row">'+mkd('Heart',lr.heart,fr.heart)+mkd('Head',lr.head,fr.head)+def.order.map(function(k){ return mkd(def.deltaLabel(k),lr[k],fr[k]); }).join('')+'</div>'));
        body.appendChild(el('<p class="hint" style="margin:6px 0 0">Change in Heart, Head, and each '+(culture?'of the six Cs':'section')+' since your first check.</p>'));
      }
    }

    body.appendChild(el('<div class="section-h">Team surveys</div>'));
    var codes=S.adminCodes;
    if(!codes.length){ body.appendChild(el('<p class="hint">No team surveys yet. Use \u201CInvite others\u201D below to create a survey code and invite your team.</p>')); }
    codes.forEach(function(c){
      var inv=c.invites||[], teams=S.teams||[];
      var card=el('<div class="rrow code-card"><div style="flex:1;min-width:200px"><div style="font-weight:700">'+esc(c.label)+(c.closed?' <span class="pill" style="background:#8C8472;margin-left:6px">Closed</span>':'')+'</div><div class="s"><code>'+esc(c.code)+'</code> \u00B7 '+c.count+' response'+(c.count===1?'':'s')+(inv.length?' \u00B7 '+inv.length+' invited':'')+' \u00B7 created '+fmtDate(c.created)+(c.teamName?' \u00B7 combined scores shared with '+esc(c.orgName)+' for '+esc(c.teamName):'')+'</div></div><div class="acct-actions"><button class="btn btn-ghost" data-a="inv">Invite and track</button><button class="btn btn-ghost" data-a="lead">'+(memberRun()?'Add your own view':'Answer as the leader')+'</button>'+(teams.length||c.team?'<button class="btn btn-ghost" data-a="share">Portal sharing</button>':'')+(S.confirmDel===c.code?'<span style="font-size:12px;color:#8A5A2B">Remove it and every answer? This can’t be undone.</span><button class="btn btn-ghost" data-a="yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost" data-a="no">Cancel</button>':'<button class="btn btn-ghost" data-a="del">Remove</button>')+'<button class="btn btn-p" data-a="view" '+((c.count||inv.length)?'':'disabled')+'>View results</button></div><div class="inv-host" style="display:none;flex-basis:100%;margin-top:8px"></div></div>');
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
        var minis=def.order.map(function(k){ var v=r[k]||0, pct=Math.max(8,Math.round(v/5*100));
          return '<div class="mini"><div class="mini-l">'+def.chipLabel(k)+'</div><div class="mini-track"><div class="mini-fill" style="width:'+pct+'%;background:'+def.dim(k).color+'"></div></div><div class="mini-v">'+v.toFixed(1)+'</div></div>'; }).join('');
        var card=el('<div class="svcard"><div class="svcard-top"><div><span class="sv-stage" style="background:'+q.fill+(q.pale?';color:'+q.ink+';border:1px solid #EBD3D3':'')+'">'+esc(r.zone?'Stalled':r.quadrant)+'</span> <span class="sv-total">Heart '+r.heart.toFixed(1)+' \u00B7 Head '+r.head.toFixed(1)+(row.label?' \u00B7 '+esc(row.label):'')+'</span></div><span class="sv-date">'+fmtDate(row.ts)+'</span></div><div class="minis'+(culture?' cs':'')+'">'+minis+'</div><div class="svcard-foot">'+(S.confirmDel==='r:'+row.id?'<span style="font-size:12px;color:#8A5A2B">Remove this survey?</span><button class="btn btn-ghost sv-yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost sv-no">Cancel</button>':'<button class="btn btn-ghost sv-del">Remove</button><button class="btn btn-p sv-open">View results</button>')+'</div></div>');
        var so=card.querySelector('.sv-open'); if(so) so.onclick=function(){ S.viewRow=row; go('report'); };
        var sd=card.querySelector('.sv-del'); if(sd) sd.onclick=function(){ S.confirmDel='r:'+row.id; render(); };
        var sy=card.querySelector('.sv-yes'); if(sy) sy.onclick=function(){ API.deleteResult(row.id).then(function(){ S.confirmDel=null; S.rows=null; render(); }); };
        var sn=card.querySelector('.sv-no'); if(sn) sn.onclick=function(){ S.confirmDel=null; render(); };
        list.appendChild(card); });
      body.appendChild(list);
    }
    otherVersion(body);
    renderShare(body);
  }
  /* Results and surveys from the other version of the check, for whoever has some. */
  function otherVersion(body){
    var other=culture?'team':'culture', slot=el('<div></div>'); body.appendChild(slot);
    Promise.all([supabase.from('check_results').select('id').eq('kind',other).limit(1), rpc('my_checks',{p_kind:other})]).then(function(a){
      if(!(a[0].data&&a[0].data.length)&&!(a[1]&&a[1].length)) return;
      slot.appendChild(el('<p class="res-para"><a href="'+CHECK_URL[other]+'&account=1">'+(culture?'Your results and surveys from the original Team Culture Check':'Your results and surveys from the current Team Culture Check')+'</a></p>'));
    }).catch(function(){});
  }
  function openTeam(code){ S.adminCode=code; S.adminFull=null; go('teamResults'); }
  /* share the combined scores with a team in the portal, or stop */
  function shareWindow(c,teams,done){
    modal('Share with your portal',function(b,close){
      var org=(auth.current()||{}).org;
      b.innerHTML='<p class="res-para">Leaders and admins'+(org?' at '+esc(org.name):'')+' see the combined scores '+(c.small?'as soon as one person answers':'once 3 people have answered')+'. They never see single answers or comments.</p><div class="fg"><label for="sw_t">Team</label><select id="sw_t"><option value="">Don’t share</option>'+teams.map(function(x){ return '<option value="'+x.id+'"'+(x.id===c.team?' selected':'')+'>'+esc(x.name)+'</option>'; }).join('')+'</select></div><button class="btn btn-p">Save</button><div class="msg"></div>';
      b.querySelector('button').onclick=function(){ var team=b.querySelector('#sw_t').value; API.share(c.code,team).then(function(){ close(); if(done&&team) return done(); S.adminCodes=null; render(); }).catch(function(e){ setMsg(b.querySelector('.msg'),'err-msg',e.message); }); };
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
    authPanel(host,{ check:def.kind, modes:['signin','create','reset'], mode:'signin', onDone:afterSignIn });
    body.appendChild(box);
  }

  function exportTeam(entries,code){
    var rd=function(v){ return Math.round(v*10)/10; };
    var avg=function(f){ return entries.length?rd(entries.reduce(function(a,e){return a+f(e);},0)/entries.length):''; };
    var sum=[['Measure','Team average']].concat(def.exportSummary.map(function(x){ return [x[0],avg(x[1])]; }));
    sum.push(['Responses',entries.length]);
    var qs=[['Question','Team average','Lowest','Highest']].concat(QS.map(function(q,i){ var v=entries.map(function(e){return e.r.answers[i]||0;}); return [q.code+' '+q.title,avg(function(e){return e.r.answers[i]||0;}),Math.min.apply(null,v),Math.max.apply(null,v)]; }));
    var h=['Survey code'].concat(def.exportColumns.map(function(x){return x[0];})).concat(['Quadrant','Focus area','One-to-ones']).concat(QS.map(function(q){return q.code+' '+q.title;})).concat(['Comment']);
    var rows=[h].concat(entries.map(function(e){ return [code].concat(def.exportColumns.map(function(x){return x[1](e.r);})).concat([e.r.zone?'Stalled':e.r.quadrant,e.r.focus,e.checkin||'']).concat(e.r.answers).concat([e.comment||'']); }));
    sheet.download('team-culture-'+code+'.xlsx',[{name:'Team summary',rows:sum},{name:'Questions',rows:qs},{name:'Responses',rows:rows}]);
  }

  function renderTeamResults(body){
    if(!S.adminFull){ body.appendChild(el('<p class="hint">Loading answers…</p>')); API.full(S.adminCode).then(function(f){ S.adminFull=f; render(); }).catch(function(e){ body.innerHTML='<div class="callout" role="alert">'+esc(e.message)+'</div>'; }); return; }
    var F=S.adminFull, info=F.state, entries=F.answers.map(entryOf), got=info.responses;
    var leader=F.leader?{r:score(F.leader)}:null, base=F.base?score(F.base):null, held=got-entries.length, least=info.small?1:MIN_TEAM;
    var top=el('<div class="acct-head noprint" style="margin-bottom:6px"><div><button class="btn btn-ghost" id="bk">← Your account</button> <span class="hint" style="margin-left:8px">Survey code <strong>'+esc(S.adminCode)+'</strong> · '+got+' response'+(got===1?'':'s')+'</span></div><div class="acct-actions">'+'<button class="btn btn-ghost" id="ld">'+(memberRun()?(leader?'Retake your own view':'Add your own view'):(leader?'Retake as the leader':'Answer as the leader'))+'</button>'+(entries.length<least?'':'<button class="btn btn-ghost" id="pr">Print or save as PDF</button><button class="btn btn-ghost" id="cv">Export spreadsheet</button>')+'</div></div>');
    var ldb=top.querySelector('#ld'); if(ldb) ldb.onclick=function(){ API.codeInfo(S.adminCode).then(function(i){ startLeader(S.adminCode,i.label,i.leaderFirst); }); };
    top.querySelector('#bk').onclick=function(){ S.adminCodes=null; S.adminCode=null; go('account'); };
    if(entries.length>=least){ top.querySelector('#pr').onclick=function(){ window.print(); }; top.querySelector('#cv').onclick=function(){ exportTeam(entries,S.adminCode); }; }
    body.appendChild(top);
    body.appendChild(el('<h2 style="font-size:20px;font-weight:800;margin:10px 0 0">'+esc(info.label)+'</h2>'));
    if(entries.length<least){ body.appendChild(el('<div class="callout" style="margin-top:12px"><b>Results appear once '+(least===1?'someone has':MIN_TEAM+' people have')+' responded.</b> '+got+' of '+least+' so far. Until then nothing is shown about individual answers, so everyone can answer candidly.</div>')); return; }
    if(held>0) body.appendChild(el('<div class="callout noprint" style="margin-top:12px"><b>Showing '+entries.length+' of '+got+' answers.</b> New ones appear 3 at a time while the survey is open, so no one can be picked out. Close it to see them all.</div>'));
    body.appendChild(teamNext(info));
    var agg=aggregate(entries);
    var mine=base||(leader?leader.r:null);   // "My result": the saved result chosen when the code was made, else the leader's own answers
    renderReport(body,agg,{team:{n:agg.n,points:agg.points,range:agg.range,qstats:agg.qstats,earlier:F.earlier,hhRange:agg.hhRange,blockRange:agg.blockRange},you:mine,leader:true,myLabel:'My result',leaderMissing:!mine});
    renderTeamExtras(body,agg,entries,leader);
    var cmp=el('<div></div>'); body.appendChild(cmp); if(!memberRun()) comparePanel(cmp,S.adminCode);   // it compares a leader's own checks
    body.appendChild(el('<div class="section-h">Individual responses</div>'));
    entries.forEach(function(e){
      var r=e.r;
      var card=el('<div class="rcard"><div class="rrow nohover" style="margin:0;border:none;padding:0;cursor:default"><div><div style="font-weight:700">Anonymous</div></div><div class="acct-actions" style="align-items:center">'+pillFor(r)+'<button class="btn btn-ghost" data-a="tog" style="padding:7px 12px;font-size:12px">View detail</button></div></div>'+
        '<div class="chips">'+def.order.map(function(k){ var s=def.dim(k); return '<span style="color:'+s.dark+';background:'+s.wash+'">'+def.chipLabel(k)+' '+r[k].toFixed(1)+'</span>';}).join('')+'<span style="color:#5B6570;background:#F4F1EA">Heart '+r.heart.toFixed(1)+' · Head '+r.head.toFixed(1)+'</span></div>'+
        (e.comment?'<div class="cm"><b>Comment</b><p>'+esc(e.comment)+'</p></div>':'')+'<div class="detail" style="display:none"></div></div>');
      card.querySelector('[data-a=tog]').onclick=function(){ var d=card.querySelector('.detail'), open=d.style.display==='none';
        if(open&&!d.innerHTML){ d.innerHTML='<table class="qt-table">'+QS.map(function(q,i){ var v=r.answers[i]||0, k=def.groupOf(q), s=def.dim(k); return '<tr><td style="color:'+s.dark+'">'+def.chipLabel(k)+'</td><td>'+esc(q.title)+'</td><td class="bar"><i style="width:'+(v/5*100)+'%;background:'+s.color+'"></i></td><td><b>'+v+'</b></td></tr>'; }).join('')+'</table>'; }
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
  function useCodeInfo(info){ S.smallTeam=!!info.small; S.code=info.code; S.label=info.label; S.leaderFirst=info.leaderFirst||''; S.runnerMember=!!info.member; S.orgName=info.orgName||''; S.codeClosed=!!info.closed; }
  var urlCode=nc(qsParam('code')), me=auth.current();
  S.inviteToken=qsParam('t'); S.newTeam=qsParam('team');
  if(qsParam('k')){
    var toPortal=qsParam('next')==='portal';
    S.link={ token:qsParam('k'), type:qsParam('kt')==='recovery'?'recovery':'invite', next:function(){ if(toPortal){ window.location.replace(PORTAL); return; } window.location.replace(MINE); } };
    S.screen='password';
  } else if(qsParam('result')==='latest'&&me){
    /* a survey's tab: the latest saved result, else its front page. A half-finished check is offered above the result. */
    S.screen='loading'; S.fromHistory=true;
    API.loadResults().then(function(rows){
      if(rows.length){ S.entry={r:rows[0].r,comment:rows[0].comment,saved:true,ts:rows[0].ts,id:rows[0].id}; S.screen='results'; }
      else { S.fromHistory=false; S.screen='intro'; }
      render(); }).catch(function(){ S.fromHistory=false; S.screen='intro'; render(); });
  } else if(urlCode){
    /* a team invitation goes straight to the first question; only a closed or unknown code shows the front page */
    if(S.code!==urlCode){ S.answers=blank(); S.comment=''; S.checkin=''; }
    S.asLeader=false; S.screen='loading';
    API.codeInfo(urlCode).then(function(info){ useCodeInfo(info); S.codeError=''; saveDraft();
        if(info.closed) S.screen='intro'; else { var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; S.screen='survey'; }
        render(); })
      .catch(function(){ S.code=''; S.label=''; S.codeError='x'; S.screen='intro'; render(); });
  } else {
    var direct=startsAtQuestions(window.location.search);
    var toQuestions=function(){ var f=S.answers.findIndex(function(v){return !v;}); S.idx=f<0?0:f; S.screen='survey'; };
    if(direct&&!S.code) toQuestions();
    if(S.code) API.codeInfo(S.code).then(function(info){ useCodeInfo(info); if(direct&&!info.closed&&S.screen==='intro') toQuestions(); render(); }).catch(function(){ S.code=''; S.label=''; if(direct&&S.screen==='intro') toQuestions(); render(); });
    if(qsParam('results')&&me){ S.adminCode=nc(qsParam('results')); S.screen='teamResults'; }
    else if(S.newTeam||qsParam('account')||qsParam('results')) S.screen=me?'account':'adminAuth';
  }
  render();
  if(S.newTeam&&me) setTimeout(function(){ var b=root.querySelector('.share-box'); if(b) b.scrollIntoView({block:'start'}); },900);
}
