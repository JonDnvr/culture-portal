// The two leader checks: Inspirational Leadership (the 6Cs) and Leadership Maturity, with feedback from others by code.
// Ported from the website's plugin; the questions, scoring and result pages are unchanged. Everything here is
// private to the leader. The only thing that can leave is one focus, when they add it to their action items.
import { supabase, rpc } from './client.js';
import { auth, authPanel, choosePassword, el, esc, invitePanel, modal, sheet, topBar, validEmail, PORTAL, SITE, CHECK_URL } from './core.js';
import { QS, RESP, RESP_ORDER, STAGE_META, STAGE_DESC, FOCUS, RESP_ADVICE, QS_OTHERS, CS_GROUP, CI, CI_OTHERS, CS } from './leaderQuestions.js';
import { comparePanel } from './compare.js';

export function start(root, kind) {
  function detectTraps(rs){
    var traps=[];
    var found=(rs.vision+rs.culture)/2;
    var engine=(rs.execution+rs.relationships)/2;
    if(engine>=3.5 && found<=2.6){
      traps.push({name:'The Super-Manager trap',
        p:'Your engine is running, but your energy is still in doing and managing rather than in Vision and Culture. The risk is micromanaging the machine while the foundation goes untended. The next move is up, not harder: spend your hours on direction and environment.'});
    }
    if(found>=3.5 && engine<=2.6){
      traps.push({name:'The Visionary Ghost trap',
        p:'You are leading on vision and culture, but the operating discipline underneath is thin. Big ideas without machinery to execute them leave a team in the Soulful quadrant: great intention, poor follow-through. Install accountability and rhythm so your vision has an engine to carry it.'});
    }
    return traps;
  }

  var MIN_RATERS = 3;                       // group averages and comments show at 3 or more responses
  function fill(t,name){ return String(t).replace(/\[Name\]/g, name||'this leader'); }
  function stageOfTotal(t){ return t<2.3?'Doing':t<3.8?'Managing':'Leading'; }   // t = average of the ten questions

  var NC = CI.length, NM = QS.length;       // 18 Centeredness items, then 10 maturity questions: 28 in all
  var NQ = NC + NM;
  /* One page per check. The answer slots stay numbered 0 to 27 (the 18 Centeredness items, then the 10 maturity
     questions); each check uses its own run of slots. */
  var IS_CEN = kind==='inspire', CHECK = IS_CEN?'cen':'mat';
  var SLOTS=[]; for(var _i=IS_CEN?0:NC;_i<(IS_CEN?NC:NQ);_i++) SLOTS.push(_i);
  var NA = SLOTS.length;
  var PAGE = { cen:CHECK_URL.inspire, mat:CHECK_URL.maturity };
  var CHECK_NAME = { cen:'Inspirational Leadership Check', mat:'Leadership Maturity Check' };
  var MINUTES = { cen:'seven', mat:'four' };
  function csBand(v){ return v<2.6?'thin':v<3.9?'building':'strong'; }
  var CS_BAND_COLOR = { thin:'#B3702B', building:'#A1742C', strong:'#4E9055' };
  function r1(v){ return Math.round(v*10)/10; }
  function avgOf(a){ return a.length?a.reduce(function(x,y){return x+y;},0)/a.length:0; }
  function c6Of(ci){ return CS.map(function(c){ return avgOf(c.items.map(function(i){return ci[i];})); }); }   // six C scores, unrounded
  function cenOf(ci){ return avgOf(c6Of(ci)); }       // Centeredness: the average of the six C scores
  function validCi(ci){ return !!ci&&ci.length===NC&&ci.every(function(v){return v>=1;}); }

  /* Spike, gaps, and the Centeredness read. A spike is one C at 4.5 or higher and counts only if no C is 2.0 or below. A gap is any C below 2.7. */
  function csRead(c6){
    var order=c6.map(function(v,i){return {i:i,v:v};}).sort(function(a,b){return b.v-a.v;});
    var high=order.filter(function(x){return x.v>=4.5;}).slice(0,2).map(function(x){return x.i;});
    var low=c6.map(function(v,i){return {i:i,v:v};}).filter(function(x){return x.v<=2;}).map(function(x){return x.i;});
    var gaps=c6.map(function(v,i){return {i:i,v:v};}).filter(function(x){return x.v<2.7;}).sort(function(a,b){return a.v-b.v;}).map(function(x){return x.i;});
    return {spike:low.length?[]:high, blocked:(low.length&&high.length)?{high:high[0],low:low[0]}:null, gaps:gaps, strongest:order[0].i, weakest:order[order.length-1].i};
  }
  function csNames(list){ return list.map(function(i){return CS[i].name;}).join(' and '); }
  /* Centeredness is the average of the six Cs. A score is a snapshot: getting results is one part of an inner practice. */
  function cenNote(){
    return '<div class="callout" style="margin-top:12px"><b>One part of an inner practice.</b> A score is a snapshot, not a verdict. Getting your results is one part of an inner practice; the practices under each C are how it grows.</div>';
  }

  /* Spider graph. series: [{label, vals:[6], color}]. Heart Cs read green, Bridge gold, Head blue. center = the Centeredness score, shown in the middle. */
  function radarSVG(series,center,showFirst){
    var W=460,H=400,cx=W/2,cy=H/2+6,R=128,N=CS.length;
    function ang(i){ return -Math.PI/2+i*2*Math.PI/N; }
    function pt(i,v){ var r=R*(Math.max(1,Math.min(5,v))-1)/4, a=ang(i); return [cx+r*Math.cos(a), cy+r*Math.sin(a)]; }
    var s='<svg class="matrix radar" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Spider graph of the six Cs">';
    for(var ring=1;ring<=5;ring++){
      var pts=[]; for(var i=0;i<N;i++){ pts.push(pt(i,ring).map(function(n){return n.toFixed(1);}).join(',')); }
      s+='<polygon points="'+pts.join(' ')+'" fill="'+(ring===3?'#F8F6F1':'none')+'" stroke="#E4E1DA" stroke-width="'+(ring===5?1.4:1)+'"/>';
    }
    for(var j=0;j<N;j++){ var e=pt(j,5); s+='<line x1="'+cx+'" y1="'+cy+'" x2="'+e[0].toFixed(1)+'" y2="'+e[1].toFixed(1)+'" stroke="#E4E1DA"/>'; }
    [2,3,4,5].forEach(function(v){ s+='<text x="'+(cx+4)+'" y="'+(cy-R*(v-1)/4+3).toFixed(1)+'" font-size="8.5" fill="#B5BCC3">'+v+'</text>'; });
    if(center!=null) s+='<text x="'+cx+'" y="'+(cy-1)+'" text-anchor="middle" font-size="8.5" font-weight="700" letter-spacing=".08em" fill="#8A95A0">CENTERED</text><text x="'+cx+'" y="'+(cy+14)+'" text-anchor="middle" font-size="14" font-weight="800" fill="#1B3A5C">'+(+center).toFixed(1)+'</text>';
    else s+='<text x="'+cx+'" y="'+(cy+3)+'" text-anchor="middle" font-size="8.5" font-weight="700" letter-spacing=".08em" fill="#B5BCC3">CENTERED</text>';
    series.forEach(function(se,si){
      var p=se.vals.map(function(v,i){ return pt(i,v).map(function(n){return n.toFixed(1);}).join(','); });
      s+='<polygon points="'+p.join(' ')+'" fill="'+se.color+'" fill-opacity="'+(si===0?0.2:0.14)+'" stroke="'+se.color+'" stroke-width="2.2" stroke-linejoin="round"'+(si>0?' stroke-dasharray="5,3"':'')+'/>';
      se.vals.forEach(function(v,i){ var q=pt(i,v); s+='<circle cx="'+q[0].toFixed(1)+'" cy="'+q[1].toFixed(1)+'" r="4.2" fill="'+se.color+'" stroke="#fff" stroke-width="1.5"/>'; });
    });
    CS.forEach(function(c,i){
      var a=ang(i), lx=cx+(R+22)*Math.cos(a), ly=cy+(R+22)*Math.sin(a)+4, anchor=Math.cos(a)>0.3?'start':Math.cos(a)<-0.3?'end':'middle';
      s+='<text x="'+lx.toFixed(1)+'" y="'+ly.toFixed(1)+'" text-anchor="'+anchor+'" font-size="13" font-weight="800" fill="'+CS_GROUP[c.grp].color+'">'+c.name+'</text>';
      if(series.length===1||showFirst){ s+='<text x="'+lx.toFixed(1)+'" y="'+(ly+13).toFixed(1)+'" text-anchor="'+anchor+'" font-size="11" font-weight="700" fill="#5B6570">'+(+series[0].vals[i]).toFixed(1)+'</text>'; }
    });
    return s+'</svg>';
  }
  function radarBlock(series,note,center,showFirst){
    var legend=series.length>1?'<div class="radar-legend">'+series.map(function(se,si){return '<span><i style="display:inline-block;width:14px;height:0;border-top:3px '+(si?'dashed':'solid')+' '+se.color+';vertical-align:middle;margin-right:6px"></i>'+esc(se.label)+'</span>';}).join('')+'</div>':'';
    return el('<div><div class="matrix-wrap">'+radarSVG(series,center,showFirst)+legend+'</div><p class="hint" style="margin:6px 0 0">'+note+'</p></div>');
  }
  var C_NOTE='Heart: Connection, Cheer (green). Character and Craft bridge heart and head (gold). Head: Change, Cause (blue). Centeredness sits where all six meet.';

  /* Part 1 results: Centeredness and the 6Cs, for a leader's own answers. */
  function renderCs(body,r){
    var ci=r.cs;
    body.appendChild(el('<div class="part-band">Centeredness and your 6Cs: how you inspire</div>'));
    if(!validCi(ci)){ body.appendChild(el('<div class="callout">This result has no Centeredness answers.</div>')); return; }
    var c6u=c6Of(ci), c6=c6u.map(r1), cav=avgOf(c6u), cen=cenOf(ci), rd=csRead(c6u), cenB=csBand(cen);
    body.appendChild(el('<p class="res-para">The 6Cs are what you build in yourself, then in your people, then in your culture. Centeredness is the result of the six: steady under pressure, choosing your response. Your spike matters more than being well rounded: aim for one strong C and no glaring gap.</p>'));
    body.appendChild(radarBlock([{label:'You',vals:c6,color:'#1B3A5C'}],C_NOTE,cen));
    body.appendChild(el('<div class="callout" style="background:#E6EDF4;border-color:#B5CFE2;color:#1B3A5C"><b>Centeredness: '+cen.toFixed(1)+'</b> <span class="rbar-val" style="color:'+CS_BAND_COLOR[cenB]+'">'+cenB+'</span><br>The average of your six C scores, each the average of its three questions.</div>'));
    body.appendChild(el(cenNote()));
    var spikeTxt = rd.spike.length ? esc(csNames(rd.spike))+' ('+rd.spike.map(function(i){return c6[i].toFixed(1);}).join(', ')+'). Make it visible; it is how people will describe you.'
      : rd.blocked ? esc(CS[rd.blocked.high].name)+' ('+c6[rd.blocked.high].toFixed(1)+') is a strength, but '+esc(CS[rd.blocked.low].name)+' is at '+c6[rd.blocked.low].toFixed(1)+'. Fix that first, or the spike becomes a blind spot.'
      : 'No spike yet. Your strongest C is '+esc(CS[rd.strongest].name)+' ('+c6[rd.strongest].toFixed(1)+'). Pick one C to build into a visible strength.';
    var gapTxt = rd.gaps.length ? esc(csNames(rd.gaps))+' ('+rd.gaps.map(function(i){return c6[i].toFixed(1);}).join(', ')+'). '+esc(CS[rd.gaps[0]].name)+' drains when a leader '+esc(CS[rd.gaps[0]].drain)+'.'
      : 'None of the six is below 2.7, which is what keeps a spike from becoming a blind spot.';
    body.appendChild(el('<div class="two" style="margin-top:12px">'+
      '<div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Your spike</b><br>'+spikeTxt+'</div>'+
      '<div class="callout"><b>'+(rd.gaps.length?'A gap to shore up':'No glaring gap')+'</b><br>'+gapTxt+'</div></div>'));
    body.appendChild(el('<div class="section-h">Your six Cs</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">Select a C to see its three questions, what a 5 looks like, and practices to build it.</p>'));
    CS.forEach(function(c,i){
      var v=c6[i], b=csBand(c6u[i]), col=CS_GROUP[c.grp].color, pct=Math.max(6,Math.round(v/5*100));
      var vals=c.items.map(function(ix){return ci[ix];}), ia=c.items[vals.indexOf(Math.max.apply(null,vals))], ib=c.items[vals.indexOf(Math.min.apply(null,vals))], gapC=Math.abs(ci[ia]-ci[ib])>=1.5;   // the highest and lowest of the three
      var pane='<div class="cs-pane"><table class="qt-table">'+c.items.map(function(ix){ return '<tr><td><button type="button" class="q-link" data-q="'+ix+'">'+esc(CI[ix].code+' '+CI[ix].short)+'</button></td><td class="bar"><i style="width:'+(ci[ix]/5*100)+'%;background:'+col+'"></i></td><td><b>'+ci[ix]+'</b></td></tr>'; }).join('')+'</table>'+
        (gapC?'<p><b>'+c.name+': '+'two of your items differ'+'</b> ('+esc(CI[ia].short)+' '+ci[ia]+', '+esc(CI[ib].short)+' '+ci[ib]+'). That gap shows where you can grow.</p>':'')+
        '<p><b>What a 5 looks like.</b></p><ul>'+c.items.map(function(ix){return '<li>'+esc(CI[ix].a5)+'</li>';}).join('')+'</ul><p><b>Practices</b></p><ul>'+c.build.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul>'+(b==='thin'?'<p><b>What drains it.</b> Leaders who '+esc(c.drain)+'.</p>':'')+'</div>';
      var row=el('<div class="rbar-row"><button type="button" class="rbar-head" aria-expanded="false"><span class="rbar-top"><span class="rbar-name"><span class="chev">▸</span> <span style="color:'+col+'">'+c.name+'</span> <span class="cs-ask">'+esc(c.ask)+'</span></span><span class="rbar-right"><span class="rbar-val" style="color:'+CS_BAND_COLOR[b]+'">'+b+' · '+v.toFixed(1)+'</span><span class="rbar-toggle">View practices</span></span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+pct+'%;background:'+col+'"></span></span></button><div class="rbar-q" hidden>'+pane+'</div></div>');
      var hd=row.querySelector('.rbar-head'), pn=row.querySelector('.rbar-q');
      wireQ(row);
      hd.onclick=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide practices':'View practices'; };
      body.appendChild(row);
    });
    if(r.mix&&r.mix.length){
      var mixBox=el('<div class="callout" style="margin-top:12px"><b>Items where you chose two very different answers</b><p style="margin:6px 0 0">You chose both 1 and 5 for these topics. Consider what drives you to each extreme and how you can more consistently choose to respond with a 5 behavior. Select the topic to see each question.</p><ul style="margin:6px 0 0 18px">'+r.mix.map(function(m){ return '<li><button type="button" class="q-link" data-q="'+m.i+'">'+esc(CI[m.i].title)+'</button>'+(m.note?'. Your note: '+esc(m.note):'')+'</li>'; }).join('')+'</ul></div>');
      wireQ(mixBox);
      body.appendChild(mixBox);
    }
  }

  /* Variation: how much raters disagree with each other. Spread is the standard deviation of their answers;
     0.8 or more is flagged as high, and the top three are highlighted. */
  var HI_SD = 0.8;
  function sdOf(vals){ var m=mean(vals); return Math.sqrt(mean(vals.map(function(x){return (x-m)*(x-m);}))); }
  function spreadStats(vals){ return { min:Math.min.apply(null,vals), max:Math.max.apply(null,vals), sd:sdOf(vals) }; }
  function spreadBar(sd){ return '<span class="var-track"><i style="width:'+Math.min(100,Math.round(sd/1.6*100))+'%"></i></span>'+sd.toFixed(1); }

  /* 360: your Centeredness and 6Cs next to how others see them. Rc = each rater's 18 Part 1 answers. */
  function renderCsCompare(body,selfCi,Rc,cStats,topSet,leaderName,afterCs){
    var n=Rc.length, oItems=CI.map(function(_,i){ return mean(Rc.map(function(r){return r[i];})); });
    var c6o=c6Of(oItems), cenO=cenOf(oItems), rdO=csRead(c6o);
    var haveSelf=validCi(selfCi), c6s=haveSelf?c6Of(selfCi):null, cenS=haveSelf?cenOf(selfCi):null;
    body.appendChild(el('<div class="part-band">Centeredness and the 6Cs: you and others</div>'));
    var series=[]; if(haveSelf) series.push({label:'You',vals:c6s.map(r1),color:'#1B3A5C'});
    series.push({label:'Others-Avg ('+n+')',vals:c6o.map(r1),color:'#D4A017'});
    body.appendChild(radarBlock(series,haveSelf?'Where the two shapes differ most is where your view and theirs differ most.':'Your own answers were not part of the result this request compares against, so only others\u2019 view is shown.'));
    body.appendChild(el('<div class="two"><div class="callout" style="background:#E6EDF4;border-color:#B5CFE2;color:#1B3A5C"><b>Centeredness: you '+(haveSelf?cenS.toFixed(1):'\u2014')+'</b><br>The average of your six C scores.</div><div class="callout"><b>Others: '+cenO.toFixed(1)+'</b><br>The average of their six C scores.'+(rdO.spike.length?' Others see your spike as <b>'+esc(csNames(rdO.spike))+'</b>.':'')+'</div></div>'));
    body.appendChild(el(cenNote()));
    if(haveSelf){
      var blind=[], hidden=[];
      CS.forEach(function(c,i){ var d=c6o[i]-c6s[i]; if(d<=-1) blind.push(i); else if(d>=1) hidden.push(i); });
      var li=function(list){ return '<ul style="margin:6px 0 0 18px">'+list.map(function(i){return '<li>'+esc(CS[i].name)+' (you '+c6s[i].toFixed(1)+', others '+c6o[i].toFixed(1)+')</li>';}).join('')+'</ul>'; };
      body.appendChild(el('<div class="two"><div class="callout"><b>Possible blind spots</b><br><span style="font-size:12px">Others rate these at least a point lower.</span>'+(blind.length?li(blind):'<p style="margin-top:6px">None.</p>')+'</div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Hidden strengths</b><br><span style="font-size:12px">Others rate these at least a point higher.</span>'+(hidden.length?li(hidden):'<p style="margin-top:6px">None.</p>')+'</div></div>'));
    }
    body.appendChild(el('<div class="section-h">Your six Cs: you and others</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">Select a C to see its three questions: your answer, the others’ average, the range, and the variation. Select a question to read it.</p>'));
    CS.forEach(function(c,i){
      var a=haveSelf?c6s[i]:null, b=c6o[i], d=a!=null?+(b-a).toFixed(1):0, st=cStats[i];
      var cls=Math.abs(d)<1?'close':d<0?'blind':'strong';
      var txt=a==null?'':Math.abs(d)<0.3?'Closely aligned':(d<0?'Others rate this '+Math.abs(d).toFixed(1)+' lower':'Others rate this '+d.toFixed(1)+' higher');
      var qrows=c.items.map(function(ix){
        var you=haveSelf?selfCi[ix]:null, o=oItems[ix], s=spreadStats(Rc.map(function(r){return r[ix];})), dq=you?o-you:0, col=Math.abs(dq)<1?'':dq<0?'#B3261E':'#2C6B3C';
        return '<tr><td><button type="button" class="q-link" data-q="'+ix+'">'+esc(CI[ix].code+' '+CI[ix].short)+'</button></td><td><b>'+(you||'—')+'</b></td><td><b style="color:'+col+'">'+o.toFixed(1)+'</b></td><td style="color:#9AA3AB">'+s.min+'–'+s.max+'</td><td>'+spreadBar(s.sd)+'</td></tr>'; }).join('');
      var row=el('<div class="cmp-row rbar-row'+(topSet&&topSet['c'+i]?' var-hi':'')+'"><div class="cmp-head" role="button" tabindex="0" aria-expanded="false"><div class="cmp-top"><span class="rbar-name"><span class="chev">▸</span> <span style="color:'+CS_GROUP[c.grp].color+'">'+c.name+'</span>'+(st.sd>=HI_SD?'<span class="var-tag">High variation</span>':'')+'</span><span class="rbar-right"><span class="cmp-gap '+cls+'">'+txt+'</span><span class="rbar-toggle">View questions</span></span></div>'+
        (a!=null?'<div class="cmp-bar"><span class="cmp-k">You</span><span class="cmp-track"><i style="width:'+Math.round(a/5*100)+'%;background:#1B3A5C"></i></span><b>'+a.toFixed(1)+'</b></div>':'')+
        '<div class="cmp-bar"><span class="cmp-k">Others-Avg</span><span class="cmp-track"><i style="width:'+Math.round(b/5*100)+'%;background:#D4A017"></i><span class="cmp-rng" style="left:'+(st.min/5*100)+'%;width:'+Math.max(1.5,(st.max-st.min)/5*100)+'%"></span></span><b>'+b.toFixed(1)+'</b><span class="cmp-rngtxt">range '+st.min.toFixed(1)+'–'+st.max.toFixed(1)+'</span></div></div>'+
        '<div class="rbar-q" hidden><table class="qt-table cmp-table"><tr><th>Question</th><th>You</th><th>Others-Avg</th><th>Range</th><th>Variation</th></tr>'+qrows+'</table></div></div>');
      var hd=row.querySelector('.cmp-head'), pn=row.querySelector('.rbar-q');
      var toggle=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide questions':'View questions'; };
      hd.onclick=toggle; hd.onkeydown=function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggle(); } };
      wireQ(row,leaderName);
      body.appendChild(row);
    });
    if(afterCs) afterCs();
  }

  /* ─── API ──────────────────────────────────────────────────────────
     Your own results are rows only you can read. What others answer comes only from functions that hold it back until
     3 people have answered, and never with a name or a time. */
  var CACHE = { results:null, requests:null };
  var LOW = IS_CEN?0:NC;      // where this check's slots start
  function resultOf(answers){ var all=blank(); answers.forEach(function(v,i){ all[LOW+i]=v; }); return score(all); }
  function rowOf(d){ return Object.assign(resultOf(d.answers),{ id:d.id, mix:d.mix||[], note:d.comment||'', completed_at:d.taken_at }); }
  function mine(r){ return IS_CEN?r.cs:r.answers; }
  function fail(x,msg){ if(x.error) throw new Error(msg||x.error.message); return x.data; }
  function reqOf(s){ return Object.assign({},s,{ invited:(s.invites||[]).length }); }
  function adopt(u){ CACHE.results=null; CACHE.requests=null; S.email=u?u.email:''; }
  var STORE = {
    getAccount:  function(){ return auth.current(); },
    getResults:  function(){ return CACHE.results||[]; },
    loadResults: function(){
      if(!auth.current()) return Promise.resolve([]);
      return supabase.from('check_results').select('*').eq('kind',kind).order('taken_at',{ascending:false}).then(function(x){ CACHE.results=fail(x).map(rowOf); return CACHE.results; });
    },
    saveResult: function(result,note){
      return supabase.from('check_results').insert({ kind:kind, answers:mine(result), comment:note||'', mix:result.mix||[] }).select('id').single()
        .then(function(x){ var d=fail(x,'Your result could not be saved. Try again.'); CACHE.results=null; return d; });
    },
    loadRequests: function(){ return rpc('my_checks',{p_kind:kind}).then(function(l){ CACHE.requests=l.map(reqOf); return CACHE.requests; }); },
    createRequest: function(label,code,resultId){ var b=STORE.getResults().filter(function(x){ return String(x.id)===String(resultId); })[0]; return rpc('check_create',{ p_label:label, p_code:code, p_base:b?mine(b):null, p_kind:kind }); },
    requestState: function(code){ return rpc('check_full',{p_code:code}).then(function(f){
      return Object.assign({},f.state,{ leaderName:auth.current().name, self:resultOf(f.base), results:f.answers.map(function(a){ var c={}; Object.keys(a.notes||{}).forEach(function(k){ c[LOW+Number(k)]=a.notes[k]; }); return Object.assign(resultOf(a.answers),{comments:c}); }) }); }); },
    deleteResult: function(id){ return supabase.from('check_results').delete().eq('id',id).then(function(x){ fail(x); CACHE.results=null; }); },
    deleteRequest:function(code){ return rpc('check_remove',{p_code:code}).then(function(){ CACHE.requests=null; }); },
    /* people answering (no sign-in) */
    publicInfo:   function(code){ return rpc('check_info',{p_code:code}).then(function(i){ return i?Object.assign({},i,{leaderName:i.leader}):{error:true}; }); },
    sendResponse: function(o){ return rpc('check_submit',{ p_code:o.code, p_answers:o.answers, p_token:o.token||null, p_notes:o.notes }); }
  };
  /* a code for another check opens that one */
  function elsewhere(i,code,token,replace){ if(!i||i.error||i.kind===kind) return false; var u=(CHECK_URL[i.kind]||'/checks'), q=u+(u.indexOf('?')>=0?'&':'?')+'code='+encodeURIComponent(code)+(token?'&t='+encodeURIComponent(token):''); if(replace) window.location.replace(q); else window.location.href=q; return true; }

  /* ─── STATE ────────────────────────────────────────────────────── */
  var DRAFT='hlg_lm_draft_v5_'+kind;
  function blank(){ return new Array(NQ).fill(0); }
  function shuffle(a){ a=a.slice(); for(var i=a.length-1;i>0;i--){ var j=Math.floor(Math.random()*(i+1)), t=a[i]; a[i]=a[j]; a[j]=t; } return a; }
  /* The order questions appear in. The leader's Centeredness items are shuffled and the three answers on each are shown in random order
     with no labels; raters and the maturity questions keep the order printed here. */
  function seqPlain(){ return SLOTS.slice(); }
  function seqSelf(){ return IS_CEN?shuffle(SLOTS):SLOTS.slice(); }
  function shufAll(){ var m={}; for(var i=0;i<NC;i++) m[i]=shuffle([1,3,5]); return m; }
  function blankRater(){ return {code:'',token:'',info:null,answers:blank(),idx:0,comments:{},open:{}}; }
  function loadDraft(){
    try{ var d=JSON.parse(sessionStorage.getItem(DRAFT)); if(d&&d.answers&&d.answers.length===NQ&&d.order&&d.order.length===NA) return d; }catch(e){}
    return {answers:blank(),note:'',order:seqSelf(),shuf:shufAll(),picks:{},mixNotes:{}};
  }
  function saveDraft(){ try{ sessionStorage.setItem(DRAFT,JSON.stringify({answers:S.answers,note:S.note,order:S.order,shuf:S.shuf,picks:S.picks,mixNotes:S.mixNotes})); }catch(e){} }
  var D0=loadDraft();
  var S = { screen:'intro', idx:0, answers:D0.answers, note:D0.note||'', order:D0.order, shuf:D0.shuf, picks:D0.picks||{}, mixNotes:D0.mixNotes||{}, result:null, email:'', saved:false, saving:false, lastResultId:null,
            authMode:'create', showAuth:false, introAuthMode:'signin', viewReportId:null, loadingResults:false,
            shareCode:'', confirmDel:null, shareOpen:false, shareScroll:false, f360:'', f360From:'account', f360State:null, link:null,
            rater:blankRater() };

  /* ─── SCORING ──────────────────────────────────────────────────── */
  function calcResp(ans){
    var acc={vision:0,culture:0,relationships:0,execution:0}, wsum={vision:0,culture:0,relationships:0,execution:0};
    QS.forEach(function(q,i){
      var v=ans[i]||0; if(!v) return;
      Object.keys(q.weights).forEach(function(k){ acc[k]+=v*q.weights[k]; wsum[k]+=q.weights[k]; });
    });
    var resp={}; RESP_ORDER.forEach(function(k){ resp[k]= wsum[k] ? +(acc[k]/wsum[k]).toFixed(1) : 0; });
    return resp;
  }
  /* Items where the leader picked both the 1 answer and the 5 answer are flagged; each flagged item gets an optional follow-up question. */
  function mixOf(){
    var out=[]; for(var i=0;i<NC;i++){ var p=S.picks[i]||[]; if(p.length===2&&p.indexOf(1)>=0&&p.indexOf(5)>=0) out.push({i:i,note:(S.mixNotes[i]||'').trim()}); }
    return out;
  }
  function score(answers,mix){
    if(IS_CEN){ var c=answers.slice(0,NC), rc={ check:'cen', total:0, stage:'', resp:{}, answers:[], cs:c }; if(mix&&mix.length) rc.mix=mix; return rc; }
    var a10=answers.slice(NC,NQ), avg=avgOf(a10);                       // the stage score is the maturity average
    return { check:'mat', total:+avg.toFixed(2), stage:stageOfTotal(avg), resp:calcResp(a10), answers:a10, cs:[] };
  }

  function stageOfVal(v){ return v<2.6?'Doing':v<3.9?'Managing':'Leading'; }

  /* ─── OUTCOME READS: Longevity and Scale ──────────────────────────
     These are not scored responsibilities. They are what you get when
     the four responsibilities work together. Each reads from the areas
     that most drive it, so the two axes on the plot earn their place
     without asking the leader to rate an outcome directly.

       Longevity: execution (cash flow), vision (adapts to demand),
                  culture (character and compliance), plus business
                  independence (Q3) as the durability signal.
       Scale:     execution (repeatable), relationships (more leaders
                  and connections), culture (strong culture), plus the
                  overall stage as the growth-capacity signal.
       Excellence: execution (quality and follow-through), culture (craft
                  and motivation), relationships (customers and colleagues feel it),
                  plus how clearly standards are named and held with candor
                  (Q8 values in practice, Q9 candor and trust). */
  function outcomeReads(r){
    var ans=r.answers||S.answers;
    var q3=(ans&&ans[2])||0;                       // Business independence
    var stageVal = ({Doing:1.8,Managing:3.2,Leading:4.5})[stageOfTotal(r.total)];  // stage as a 1-5 signal
    var q8=(ans&&ans[7])||0, q9=(ans&&ans[8])||0;   // values in practice, candor and trust
    var standards=(q8&&q9)?(q8+q9)/2:(q8||q9||3);   // how clearly the standard is named and held with candor
    var excellence = (r.resp.execution*0.9 + r.resp.culture*0.9 + r.resp.relationships*0.8 + standards*1.0)/3.6;
    var longevity = (r.resp.execution*0.9 + r.resp.vision*0.8 + r.resp.culture*0.8 + q3*1.0)/3.5;
    var scale     = (r.resp.execution*0.9 + r.resp.relationships*0.9 + r.resp.culture*0.7 + stageVal*1.0)/3.5;
    function band(v){ return v<2.6?'thin':v<3.9?'building':'strong'; }
    return {
      longevity:{ val:+longevity.toFixed(1), band:band(longevity) },
      scale:{ val:+scale.toFixed(1), band:band(scale) },
      excellence:{ val:+excellence.toFixed(1), band:band(excellence) }
    };
  }
  var OUTCOME_LINE = {
    longevity:{
      thin:'The business still leans hard on you. Cash flow, adaptation, and compliance depend on your presence, so what you have built would struggle to outlast your involvement. Strengthening Execution and business independence is what makes it durable.',
      building:'The pieces of a lasting business are forming. Execution generates cash, vision is starting to adapt to changing demand, and the culture carries some of the character the business runs on. The gap now is making the business run without you in every decision.',
      strong:'This looks built to last. Execution generates dependable cash flow, vision adapts as demand shifts, culture holds the character and compliance the business depends on, and it can run without you. Protect that; do not let growth quietly erode it.'
    },
    scale:{
      thin:'Growth would strain what you have. Execution is not yet repeatable, and there are not enough leaders or strong enough connections to carry more volume. Build repeatable execution and grow leaders before you push for scale.',
      building:'You have the beginnings of a business that can grow. Execution is becoming repeatable and you are developing people, but the leadership bench and connections are not deep enough yet to scale cleanly. Keep growing leaders and hardening the system.',
      strong:'You are positioned to grow. Execution repeats, you are building more leaders, and the culture and connections are strong enough to carry more weight. The system can take on volume without breaking.'
    },
    excellence:{
      thin:'The standard still depends on you. Quality and follow-through vary by person and by day, and hard truths get softened, so excellent work is the exception rather than the habit. Strengthen Execution and the way people give and hold each other to feedback.',
      building:'Pockets of excellent work are forming. Execution is steadier, the culture supports craft, and standards are named, but they are not yet held the same way everywhere. Keep making the standard explicit and hold it with candor.',
      strong:'This looks like a place that does excellent work on purpose. Execution is dependable, culture rewards craft, customers and colleagues feel it, and people hold each other to a high standard with care. Protect it as you grow.'
    }
  };

  /* ─── HELPERS ──────────────────────────────────────────────────── */
  function fmtDate(ts,long){ try{ return new Date(ts).toLocaleDateString(undefined,long?{year:'numeric',month:'long',day:'numeric'}:{year:'numeric',month:'short',day:'numeric'}); }catch(e){ return ''; } }
  function mean(a){ return a.length?a.reduce(function(x,y){return x+y;},0)/a.length:0; }
  function qsParam(k){ try{ return new URLSearchParams(window.location.search).get(k)||''; }catch(e){ return ''; } }
  function pageUrl(){ return window.location.origin+PAGE[CHECK]; }
  function slug(t){ return String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||'feedback'; }
  function suggestCode(label){ return slug(label)+'-'+Math.random().toString(36).slice(2,6); }
  function setMsg(node,cls,t){ node.innerHTML='<div class="'+cls+'">'+esc(t)+'</div>'; }
  function firstOf(n){ return String(n||'').trim().split(/\s+/)[0]||'this leader'; }   // raters see the leader's first name only
  function raterName(){ var i=S.rater.info; return firstOf(i&&i.leaderName); }
  function printBtn(){ var b=el('<button class="btn btn-ghost noprint" style="margin:18px 0 0">Print or save as PDF</button>'); b.onclick=function(){ window.print(); }; return b; }
  function backBtn(label,fn){ var b=el('<button class="btn btn-ghost noprint" style="margin-bottom:16px">← '+esc(label)+'</button>'); b.onclick=fn; return b; }
  /* ─── ROUTER / SHELL ───────────────────────────────────────────── */
  var RATER_SCREENS=['rIntro','rSurvey','rDone'];
  function isRater(){ return RATER_SCREENS.indexOf(S.screen)>=0; }
  function go(screen){ S.screen=screen; if(screen!=='results'&&screen!=='account') S.shareOpen=false; render(); }
  function render(){
    root.innerHTML='';
    var sub = isRater() ? fill('Share your honest view of [Name]’s leadership. It takes about '+MINUTES[CHECK]+' minutes and your answers carry no name.',raterName())
                        : (IS_CEN?'Find out how you inspire and how steady you are under pressure, and where to focus next to grow your impact as a leader.':'Find out where your time and energy actually go, and where to focus next to grow your impact as a leader.');
    topBar(root,kind,S.screen==='results'?keepResult:null);
    root.appendChild(el('<div class="hd"><div class="eyebrow">Horizon Line Group · HLBS</div><h1>'+CHECK_NAME[CHECK]+'</h1><p>'+esc(sub)+'</p></div>'));
    root.appendChild(el('<div class="horizon"></div>'));
    var body=el('<div class="body"></div>'); root.appendChild(body);
    root.appendChild(el('<div class="foot"><span>Horizon Line Group · '+CHECK_NAME[CHECK]+'</span><span><a href="'+PORTAL+'">Culture Portal</a> · <a href="'+SITE.home+'">horizonlinegroup.com</a></span></div>'));
    var sc=S.screen;
    if(sc==='intro') renderIntro(body);
    else if(sc==='survey'||sc==='rSurvey') renderSurvey(body);
    else if(sc==='mixed') renderMixed(body);
    else if(sc==='results') renderResults(body);
    else if(sc==='account') renderAccount(body);
    else if(sc==='report') renderSavedReport(body);
    else if(sc==='f360') renderF360(body);
    else if(sc==='password') choosePassword(body,S.link);
    else if(sc==='signin') renderSignIn(body);
    else if(sc==='rIntro') renderRaterIntro(body);
    else if(sc==='rDone') renderRaterDone(body);
    var qn=(S.screen==='f360'&&S.f360State)?firstOf(S.f360State.leaderName):''; root.querySelectorAll('.q-link').forEach(function(bn){ if(!bn.onclick) bn.onclick=function(e){ e.stopPropagation(); qPopup(+bn.getAttribute('data-q'),qn); }; });   // any question named in a result opens
    try{ root.scrollIntoView({block:'start'}); }catch(e){}
  }

  /* Static hexagon of the six Cs, used on the intro. Colors follow the Heart / Bridge / Head groups. */
  function hexLogo(){
    var W=300,H=220,cx=150,cy=110,R=62,s='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Hexagon of the six Cs around a centered core">';
    function pt(i,r){ var a=-Math.PI/2+i*Math.PI/3; return [cx+r*Math.cos(a), cy+r*Math.sin(a)]; }
    function poly(r){ return [0,1,2,3,4,5].map(function(i){ var q=pt(i,r); return q[0].toFixed(1)+','+q[1].toFixed(1); }).join(' '); }
    s+='<polygon points="'+poly(R)+'" fill="#F4F1EA" stroke="#1B3A5C" stroke-width="1.6"/><polygon points="'+poly(R*0.55)+'" fill="#E6EDF4" stroke="#1B3A5C" stroke-width="1.2"/>';
    CS.forEach(function(c,i){ var o=pt(i,R), n=pt(i,R*0.55), col=CS_GROUP[c.grp].color; s+='<line x1="'+o[0].toFixed(1)+'" y1="'+o[1].toFixed(1)+'" x2="'+n[0].toFixed(1)+'" y2="'+n[1].toFixed(1)+'" stroke="'+col+'" stroke-width="1.6"/><circle cx="'+o[0].toFixed(1)+'" cy="'+o[1].toFixed(1)+'" r="5.5" fill="'+col+'" stroke="#fff" stroke-width="1.5"/>'; });
    s+='<text x="'+cx+'" y="'+(cy+3)+'" text-anchor="middle" font-size="8.5" font-weight="800" letter-spacing=".06em" fill="#1B3A5C">CENTERED</text>';
    CS.forEach(function(c,i){ var q=pt(i,R+18), a=-Math.PI/2+i*Math.PI/3, an=Math.cos(a)>0.3?'start':Math.cos(a)<-0.3?'end':'middle';
      s+='<text x="'+q[0].toFixed(1)+'" y="'+(q[1]+(Math.sin(a)>0.3?9:Math.sin(a)<-0.3?-2:4)).toFixed(1)+'" text-anchor="'+an+'" font-size="12.5" font-weight="800" fill="'+CS_GROUP[c.grp].color+'">'+c.name+'</text>'; });
    return s+'</svg>';
  }
  /* The maturity graphic: a square with its two diagonals, the two dash-dot arcs, and the DO, MANAGE, LEAD arrows climbing to the top right. */
  function matLogo(){
    function arrow(pts,col,edge,word,x,y,a){
      return '<polygon points="'+pts+'" fill="'+col+'" fill-opacity=".92" stroke="'+edge+'" stroke-width="2"/>'+
        '<text transform="translate('+x+','+y+') rotate('+a+')" text-anchor="middle" dominant-baseline="central" font-size="34" font-weight="800" font-family="Inter,sans-serif" fill="#fff">'+word+'</text>';
    }
    return '<svg viewBox="0 0 831 742" style="max-width:82%;margin:0 auto" role="img" aria-label="Leadership maturity: Do, Manage, Lead">'+
      '<rect x="3" y="4" width="825" height="735" fill="#fff" stroke="#1F3055" stroke-width="2"/>'+
      '<path d="M3 4 L828 739 M3 739 L828 4" fill="none" stroke="#1F3055" stroke-width="2.5"/>'+
      '<path d="M13 458 C170 462 286 586 289 736" fill="none" stroke="#C17A22" stroke-width="5" stroke-dasharray="26,12,5,12"/>'+
      '<path d="M8 114 C375 112 668 398 667 737" fill="none" stroke="#1E6B43" stroke-width="5" stroke-dasharray="26,12,5,12"/>'+
      arrow('19,699 142,579 127,560 207,549 186,637 171,618 48,737','#C94A3A','#C94A3A','DO',107,645,-44)+
      arrow('204,520 419,324 405,305 483,299 461,384 447,364 232,559','#D4AC0D','#C17A22','MANAGE',338,431,-42)+
      arrow('478,280 759,33 746,13 823,10 801,94 787,74 505,320','#1E6B43','#1E6B43','LEAD',645,166,-41)+
      '</svg>';
  }
  /* ─── INTRO ────────────────────────────────────────────────────── */
  function renderIntro(body){
    var started=S.answers.some(function(v){return v>0;});
    if(IS_CEN){
      body.appendChild(el('<div class="insp">'+hexLogo()+'<div><div class="k">How you inspire</div><h4>Six Cs, one steady center</h4><p>People follow leaders who inspire. Six Cs describe how: Character, Connection, Cheer, Craft, Change and Cause.</p><p><b>Centeredness</b> is what holds them together. When all six are present, leaders inspire with steady presence and responses.</p></div></div>'));
      body.appendChild(el('<p class="lede">This check shows how you inspire today: your strongest C, any gap to shore up, and how steady you are when pressure hits. It ends with where to focus to grow your impact most.</p>'));
    } else {
      body.appendChild(el('<div class="insp">'+matLogo()+'<div><div class="k">Where your energy goes</div><h4>Doing, Managing, Leading</h4><p>The more of your time goes to setting direction and developing others, the more the business can run without you.</p></div></div>'));
      body.appendChild(el('<p class="lede">Great leaders move their energy up over time: from <strong>doing</strong> the work, to <strong>managing</strong> it, to <strong>leading</strong> people and vision. This check shows your stage today and how to grow your impact.</p>'));
    }
    var start=el('<div class="meta" style="margin-top:0"><button class="btn btn-p" id="go">'+(started?'Continue your check':'Start your Check')+'</button><span>'+NA+' questions · about '+({cen:'7',mat:'4'})[CHECK]+' minutes · no sign-in needed</span></div>');
    start.querySelector('#go').onclick=function(){ S.idx=firstOpen(); go('survey'); };
    body.appendChild(start);
    body.appendChild(el('<p class="axis-note" style="margin-top:14px">'+(IS_CEN?'Answer from what you have done in the last three months, not what you intend. Scores stay hidden until your results.':'Rate yourself honestly, based on your default behavior and what you think most others in your business would say they see.')+'</p>'));

    var acc=STORE.getAccount();
    if(acc){
      var m=el('<div class="meta"><span>Signed in as '+esc(acc.email)+'.</span><button class="btn-link" id="myacct">Go to your account</button>'+'</div>');
      m.querySelector('#myacct').onclick=function(){ CACHE.results=null; go('account'); };
      body.appendChild(m);
    } else {
      var look=el('<div class="meta"><span>Taken this before?</span><button class="btn-link">Sign in to see your saved results</button></div>');
      look.querySelector('button').onclick=function(){ S.showAuth=!S.showAuth; S.introAuthMode='signin'; render(); };
      body.appendChild(look);
      if(S.showAuth) signInPanel(body);
    }
    var cb=el('<div class="lookup code-entry"><label for="fc_code">Have a survey code from a leader asking for your feedback?</label><div class="lookup-row"><input type="text" id="fc_code" placeholder="e.g. pat-360" autocomplete="off" /><button class="btn btn-p" id="fc_go">Rate a Leader</button></div><div class="msg"></div></div>');
    var fin=cb.querySelector('#fc_code'), fmsg=cb.querySelector('.msg');
    function goCode(){
      var c=fin.value.trim().toLowerCase(); if(!c){ fmsg.textContent='Enter the survey code from your invitation.'; return; }
      fmsg.textContent='Checking…';
      STORE.publicInfo(c).then(function(i){
        if(i.error){ fmsg.textContent='That survey code was not found. Check it with the person who invited you.'; return; }
        if(elsewhere(i,c,'')) return;
        S.rater=blankRater(); S.rater.code=c; S.rater.info=i; go(i.closed||i.mine?'rIntro':'rSurvey');
      }).catch(function(e){ fmsg.textContent=e.message; });
    }
    cb.querySelector('#fc_go').onclick=goCode;
    fin.onkeydown=function(e){ if(e.key==='Enter') goCode(); };
    body.appendChild(cb);
  }
  function signInPanel(body){
    var box=el('<div class="save-box"><h3>Your account</h3><p>Sign in to see your saved results. The same account works in every check and in the Culture Portal.</p></div>');
    var host=el('<div></div>'); box.appendChild(host);
    authPanel(host,{ modes:['signin','reset'], mode:S.introAuthMode, onMode:function(m){ S.introAuthMode=m; },
      onDone:function(user){ adopt(user); S.showAuth=false; CACHE.results=null; go('account'); } });
    body.appendChild(box);
  }

  /* ─── SURVEY (self check, and the version raters see) ──────────── */
  CI_OTHERS.forEach(function(x,i){ x.title=CI[i].title; });
  function itemAt(slot,rater){ return slot<NC ? (rater?CI_OTHERS[slot]:CI[slot]) : (rater?QS_OTHERS[slot-NC]:QS[slot-NC]); }
  /* One or two picked answers become one score: two next to each other score the midpoint; a 1 and a 5 together score 3 and flag the item. */
  function pickVal(p){ if(!p||!p.length) return 0; if(p.length===1) return p[0]; return (p[0]+p[1])/2; }
  function firstOpen(){ var f=S.order.findIndex(function(sl){ return !S.answers[sl]; }); return f<0?0:f; }
  function renderSurvey(body){
    var rater=S.screen==='rSurvey', A=rater?S.rater.answers:S.answers, idx=rater?S.rater.idx:S.idx, name=rater?raterName():'';
    var ORD=rater?seqPlain():S.order, slot=ORD[idx];
    var q=itemAt(slot,rater), pickMode=!rater&&IS_CEN;
    function t(x){ return rater?fill(x,name):x; }
    var answered=SLOTS.filter(function(s){return A[s]>0;}).length, pct=Math.round(answered/NA*100);
    var grad=IS_CEN?'linear-gradient(90deg,#4E9055,#A1742C,#1F75AE)':'linear-gradient(90deg,var(--do),var(--manage),var(--lead))';
    body.appendChild(el('<div class="prog-wrap"><div class="prog-top"><span>Question '+(idx+1)+' of '+NA+'</span><span>'+answered+' of '+NA+' answered</span></div><div class="prog-bar"><div class="prog-seg"><i style="width:'+pct+'%;background:'+grad+'"></i></div></div></div>'));
    var chipTxt=(rater?'Feedback for '+name+' · ':'')+(IS_CEN?'How '+(rater?name+' inspires':'you inspire'):'Leadership Maturity');
    body.appendChild(el('<div><span class="chip" style="'+(IS_CEN?'background:#E2F0E3;color:#2C5A33':'background:#E6EDF4;color:#1B3A5C')+'">'+esc(chipTxt)+'</span></div>'));
    if(rater) body.appendChild(el('<p class="hint" style="margin:10px 0 0">Answer from what you have seen in the last three months. '+esc(name)+' sees answers only once '+MIN_RATERS+' people have responded, without names.</p>'));
    if(pickMode) body.appendChild(el('<p class="hint" style="margin:10px 0 0">Thinking about the last three months, choose the one answer that is most like you, or two if you are between them.</p>'));
    body.appendChild(el('<div class="q-num">Question '+(idx+1)+'</div>'));
    body.appendChild(el('<div class="q-text">'+esc(t(q.sub))+'</div>'));
    if(pickMode){
      var picks=S.picks[slot]||[];
      var cards='<div class="pick-list" role="group" aria-label="Choose the answer most like you, or two">'+S.shuf[slot].map(function(v){
        var on=picks.indexOf(v)>=0; return '<button type="button" class="pick'+(on?' sel':'')+'" data-v="'+v+'" aria-pressed="'+on+'">'+esc(q['a'+v])+'</button>'; }).join('')+'</div>';
      body.appendChild(el(cards));
      body.appendChild(el('<div class="hint">Choose one answer, or two if you are between them. Two next to each other score the midpoint.</div>'));
    } else {
      var row='<div class="scale-row" role="group" aria-label="Rating from 1 to 5">';
      for(var v=1;v<=5;v++){
        var sel=A[slot]===v, hex=v<=2?'#8C5A2B':v===3?'#D4A017':'#2E7D4F';
        row+='<button class="sbtn'+(sel?' sel':'')+'" data-v="'+v+'" aria-pressed="'+sel+'" style="'+(sel?'background:'+hex+';border-color:'+hex:'')+'">'+v+'</button>';
      }
      body.appendChild(el(row+'</div>'));
      body.appendChild(el('<div class="anchors"><div><b>1</b> '+esc(t(q.a1))+'</div><div><b>3</b> '+esc(t(q.a3))+'</div><div><b>5</b> '+esc(t(q.a5))+'</div></div>'));
      body.appendChild(el('<div class="hint">2 and 4 are the in-between points. Tip: press 1–5 on your keyboard.</div>'));
    }
    if(rater){
      var cm=S.rater.comments[slot]||'', op=S.rater.open[slot]||!!cm;
      var cbox=el('<div class="item-cmt"><button type="button" class="btn-link" id="cmt-t">'+(op?'Hide comment':'Add a comment (optional)')+'</button>'+(op?'<div class="fg" style="margin-top:6px"><label for="cmt">What’s one thing '+esc(name)+' could start or keep doing? <span style="color:#9AA3AB;font-weight:400">(optional, shown without your name)</span></label><textarea id="cmt" maxlength="300" rows="2"></textarea></div>':'')+'</div>');
      body.appendChild(cbox);
      var ta=cbox.querySelector('#cmt'); if(ta){ ta.value=cm; ta.oninput=function(){ S.rater.comments[slot]=ta.value; }; }
      cbox.querySelector('#cmt-t').onclick=function(){ S.rater.open[slot]=!op; render(); };
    }

    var last=idx===NA-1;
    if(last && !rater){
      var cb=el('<div class="fg" style="margin-top:20px"><label for="nt">Notes for yourself <span style="color:#9AA3AB;font-weight:400">(optional, private, 500 characters)</span></label><textarea id="nt" maxlength="500" rows="3" placeholder="What stood out as you answered? What would you like to change?"></textarea><div class="count"><span id="cc">0</span> / 500</div></div>');
      var nta=cb.querySelector('textarea'); nta.value=S.note||''; cb.querySelector('#cc').textContent=nta.value.length;
      nta.oninput=function(){ S.note=nta.value; cb.querySelector('#cc').textContent=nta.value.length; saveDraft(); };
      body.appendChild(cb);
    }
    var nav=el('<div class="q-nav"><button class="btn btn-ghost" id="prev">'+(idx===0?'Back':'Previous')+'</button><button class="btn btn-p" id="next" '+(A[slot]?'':'disabled')+'>'+(last?(rater?'Submit feedback':'See my results'):'Next')+'</button></div>');
    var sendMsg=el('<div class="msg"></div>');
    if(last&&rater){ body.appendChild(el('<p class="hint" style="margin:14px 0 0">Your answers'+(Object.keys(S.rater.comments).some(function(k){return (S.rater.comments[k]||'').trim();})?' and comments':'')+' show to '+esc(name)+' only once '+MIN_RATERS+' people have responded, without names. Comments are shown word for word. You can go back to change any answer.</p>')); body.appendChild(sendMsg); }
    body.appendChild(nav);
    function advance(){ if(rater) S.rater.idx++; else S.idx++; render(); }
    function choose(val){
      var at=idx; A[slot]=val; if(!rater) saveDraft();
      if(!last){ setTimeout(function(){
        if(S.screen===(rater?'rSurvey':'survey') && (rater?S.rater.idx:S.idx)===at){ advance(); } },220); }
      render();
    }
    if(pickMode){
      body.querySelectorAll('.pick').forEach(function(bn){ bn.onclick=function(){
        var v=+bn.getAttribute('data-v'), pk=(S.picks[slot]||[]).slice(), at=pk.indexOf(v);
        if(at>=0) pk.splice(at,1); else { pk.push(v); if(pk.length>2) pk.shift(); }
        pk.sort(function(x,y){return x-y;}); S.picks[slot]=pk; A[slot]=pickVal(pk); saveDraft(); render();
      }; });
    } else {
      body.querySelectorAll('.sbtn').forEach(function(b){ b.onclick=function(){ choose(+b.getAttribute('data-v')); }; });
    }
    nav.querySelector('#prev').onclick=function(){
      if(idx===0){ go(rater?'rIntro':'intro'); return; }
      if(rater) S.rater.idx--; else S.idx--; render();
    };
    nav.querySelector('#next').onclick=function(){
      if(!last){ advance(); return; }
      if(!SLOTS.every(function(s){return A[s]>0;})){ var f=ORD.findIndex(function(sl){return !A[sl];}); if(rater) S.rater.idx=f; else S.idx=f; render(); return; }
      if(rater){
        var cm={}; Object.keys(S.rater.comments).forEach(function(k){ var t=(S.rater.comments[k]||'').trim(); if(t) cm[k]=t.slice(0,300); });
        var sb=nav.querySelector('#next'); sb.disabled=true; sb.textContent='Sending…';
        var notes={}; Object.keys(cm).forEach(function(k){ notes[k-LOW]=cm[k]; });
        STORE.sendResponse({code:S.rater.code,token:S.rater.token,answers:SLOTS.map(function(s){return S.rater.answers[s];}),notes:notes})
          .then(function(){ go('rDone'); }).catch(function(e){ sb.disabled=false; sb.textContent='Submit feedback'; setMsg(sendMsg,'err-msg',e.message); });
      } else { finishSelf(); }
    };
  }
  document.addEventListener('keydown',function(e){
    if((S.screen!=='survey'&&S.screen!=='rSurvey')||(e.target&&/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if(!root.offsetParent) return;
    if(e.key>='1'&&e.key<='5'){ var b=root.querySelector('.sbtn[data-v="'+e.key+'"]'); if(b) b.click(); }
  });

  function persistResult(){
    if(!S.result||S.saved||S.saving||!S.email) return Promise.resolve();
    S.saving=true; S.saveError='';
    return STORE.saveResult(S.result,S.note).then(function(row){
      S.lastResultId=row.id; S.saved=true; S.saving=false;
    }).catch(function(e){ S.saving=false; S.saveError=e.message; });
  }
  function finishSelf(skipMixed){
    if(!skipMixed && mixOf().length){ go('mixed'); return; }
    S.result=score(S.answers,mixOf()); S.saved=false; S.lastResultId=null;
    try{ sessionStorage.removeItem(DRAFT); }catch(e){}
    go('results');
    if(S.email) persistResult().then(render);
  }
  function resetSelf(){ S.answers=blank(); S.order=seqSelf(); S.shuf=shufAll(); S.picks={}; S.mixNotes={}; S.note=''; S.idx=0; S.result=null; S.saved=false; S.lastResultId=null; saveDraft(); }
  /* One optional follow-up for each Centeredness item where the leader chose both the 1 answer and the 5 answer. */
  function renderMixed(body){
    var mix=mixOf();
    body.appendChild(el('<h2 style="font-size:24px;font-weight:800;margin:6px 0 6px">One more thing (optional)</h2>'));
    body.appendChild(el('<p class="res-para">On '+(mix.length===1?'one item':mix.length+' items')+' you chose two quite different answers. A line on what brings out each can be the most useful part of your results. You can skip any of them.</p>'));
    mix.forEach(function(m){
      var it=CI[m.i], f=el('<div class="fg"><label for="mx'+m.i+'">On <b>'+esc(it.title)+'</b>, you chose two quite different answers: \u201C'+esc(it.a1)+'\u201D and \u201C'+esc(it.a5)+'\u201D. What situations bring out each one?</label><textarea id="mx'+m.i+'" maxlength="500" rows="3"></textarea></div>');
      var ta=f.querySelector('textarea'); ta.value=S.mixNotes[m.i]||''; ta.oninput=function(){ S.mixNotes[m.i]=ta.value; saveDraft(); };
      body.appendChild(f);
    });
    var nav=el('<div class="q-nav"><button class="btn btn-ghost" id="pv">Back</button><button class="btn btn-p" id="mgo">See my results</button></div>');
    nav.querySelector('#pv').onclick=function(){ S.idx=NA-1; go('survey'); };
    nav.querySelector('#mgo').onclick=function(){ finishSelf(true); };
    body.appendChild(nav);
  }

  /* The ten maturity questions as bars, lowest first. A bar opens to show the 1, 3 and 5 answers and which one was chosen. */
  function renderItemBars(body,r){
    if(!r.answers||r.answers.length!==NM) return;
    body.appendChild(el('<div class="section-h">Your ten items</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">Each bar is one question, lowest first. Select a bar to see the 1, 3 and 5 answers and which one you chose. Start with the lowest few: they show where your time is going to work others could own.</p>'));
    QS.map(function(q,i){ return {q:q,i:i,v:r.answers[i]||0}; }).sort(function(a,b){return a.v-b.v||a.i-b.i;}).forEach(function(x){
      var st=stageOfVal(x.v), sm=STAGE_META[st], pct=Math.max(6,Math.round(x.v/5*100));
      var an=function(k){ var on=Math.round(x.v)===k||(x.v%1&&Math.abs(x.v-k)<=0.5&&false); return '<p style="margin:4px 0;'+(Math.round(x.v)===k?'font-weight:700':'color:#7B8590')+'"><b>'+k+'</b> '+esc(x.q['a'+k])+(Math.round(x.v)===k?' \u2190 you':'')+'</p>'; };
      var row=el('<div class="rbar-row"><button type="button" class="rbar-head" aria-expanded="false"><span class="rbar-top"><span class="rbar-name"><span class="chev">▸</span> '+esc(x.q.title)+'</span><span class="rbar-right"><span class="rbar-val" style="color:'+sm.hex+'">'+st+' \u00B7 '+x.v+'</span><span class="rbar-toggle">View answers</span></span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+pct+'%;background:'+sm.hex+'"></span></span></button><div class="rbar-q" hidden><div class="cs-pane"><p style="margin:0 0 6px">'+esc(x.q.sub)+'</p>'+an(1)+an(3)+an(5)+(x.v%1||x.v===2||x.v===4?'<p class="hint">You chose '+x.v+', between two answers.</p>':'')+'</div></div></div>');
      var hd=row.querySelector('.rbar-head'), pn=row.querySelector('.rbar-q');
      hd.onclick=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide answers':'View answers'; };
      body.appendChild(row);
    });
  }

  /* ─── REPORT (live or saved) ───────────────────────────────────── */
  function renderReport(body, r, opts){
    opts=opts||{};
    if(IS_CEN){
      if(opts.saved&&opts.dateLabel) body.appendChild(el('<div><span class="chip" style="background:#E6EDF4;color:#1B3A5C">Result from '+esc(opts.dateLabel)+'</span></div>'));
      renderCs(body,r);
      if(r.note){ body.appendChild(el('<div class="section-h">Your notes</div>')); body.appendChild(el('<div class="callout">'+esc(r.note)+'</div>')); }
      return;
    }
    var m=STAGE_META[r.stage];
    var lead = opts.saved ? 'You were in the '+r.stage+' stage.' : 'You are leading in the '+r.stage+' stage today.';
    var sub  = opts.saved ? 'A saved report.' : 'Here is what that means, and where to focus to move up.';
    body.appendChild(el('<div><span class="chip" style="background:'+m.hex+';color:#fff">'+esc(opts.saved&&opts.dateLabel?'Result from '+opts.dateLabel:'Your result')+'</span> <span class="chip" style="background:#F4F1EA;color:#5B6570;margin-left:6px">Score '+(+r.total).toFixed(1)+' of 5</span></div>'));
    body.appendChild(el('<div class="res-h" style="color:'+m.hex+'">'+esc(lead)+'</div>'));
    body.appendChild(el('<div class="res-sub">'+esc(sub)+'</div>'));
    body.appendChild(el('<p class="res-para">'+esc(STAGE_DESC[r.stage])+'</p>'));

    body.appendChild(el('<div class="section-h">Where you sit on the maturity arrow</div>'));
    body.appendChild(el('<div class="matrix-wrap">'+matrixSVG(r)+'<div class="radar-legend"><span><i class="lg-dot" style="background:'+m.hex+'"></i>You</span></div></div>'));

    body.appendChild(el('<div class="section-h">Your four responsibilities</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">These are the four areas a leader owns. The bars show where your energy currently lands in each. Vision and Culture are the “foundation”; Relationships and Execution are the “engine.” Select one to see the questions that feed it. The right balance depends on your stage: as you move toward Leading, more of your energy belongs in Vision and Culture.</p>'));
    var lowest=RESP_ORDER.slice().sort(function(a,b){return r.resp[a]-r.resp[b];})[0];
    var hasAns=r.answers&&r.answers.length===QS.length;
    RESP_ORDER.forEach(function(k){
      var v=r.resp[k], st=stageOfVal(v), sm=STAGE_META[st], pct=Math.max(6,Math.round((v/5)*100));
      var low = k===lowest ? ' <span style="font-size:10px;color:'+sm.hex+';font-weight:700">◀ lowest</span>' : '';
      var rows=hasAns?QS.map(function(q,i){ return {q:q,i:i,w:q.weights[k]}; }).filter(function(x){return x.w>0;}).sort(function(a,b){return b.w-a.w||a.i-b.i;}).map(function(x){
        var a=r.answers[x.i]||0; return '<tr><td><button type="button" class="q-link" data-q="'+(NC+x.i)+'">'+esc(x.q.title)+'</button></td><td style="color:#7B8590;white-space:nowrap">weight '+Math.round(x.w*100)+'%</td><td class="bar"><i style="width:'+(a/5*100)+'%;background:'+sm.hex+'"></i></td><td><b>'+a+'</b></td></tr>'; }).join(''):'';
      var row=el('<div class="rbar-row"><button type="button" class="rbar-head" aria-expanded="false"><span class="rbar-top"><span class="rbar-name"><span class="chev">▸</span> '+RESP[k].name+low+'</span><span class="rbar-right"><span class="rbar-val" style="color:'+sm.hex+'">'+st+' \u00B7 '+v.toFixed(1)+'</span>'+(rows?'<span class="rbar-toggle">View questions</span>':'')+'</span></span><span class="rbar-track"><span class="rbar-fill" style="width:'+pct+'%;background:'+sm.hex+'"></span></span></button><div class="rbar-note">'+esc(RESP[k].desc)+'</div>'+(rows?'<div class="rbar-q" hidden><table class="qt-table">'+rows+'</table></div>':'')+'</div>');
      var hd=row.querySelector('.rbar-head'), pn=row.querySelector('.rbar-q');
      wireQ(row);
      hd.onclick=function(){ if(!pn) return; var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); var tg=row.querySelector('.rbar-toggle'); if(tg) tg.textContent=open?'Hide questions':'View questions'; };
      body.appendChild(row);
    });

    renderItemBars(body,r);

    var oc=outcomeReads(r);
    body.appendChild(el('<div class="section-h">What the four produce together: Longevity, Scale, and Excellence</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 12px">These are not separate scores. They are the outcomes the four responsibilities create when they work together. Longevity is whether the business lasts; Scale is whether it can grow; Excellence is whether it does great work on purpose.</p>'));
    body.appendChild(el(
      '<div class="oc3">'+
      '<div class="oc"><div class="oc-top"><span class="oc-name">Longevity</span><span class="oc-band '+oc.longevity.band+'">'+oc.longevity.band+'</span></div><p>'+esc(OUTCOME_LINE.longevity[oc.longevity.band])+'</p><div class="oc-axis">Draws on Execution · Vision · Culture · independence from you</div></div>'+
      '<div class="oc"><div class="oc-top"><span class="oc-name">Scale</span><span class="oc-band '+oc.scale.band+'">'+oc.scale.band+'</span></div><p>'+esc(OUTCOME_LINE.scale[oc.scale.band])+'</p><div class="oc-axis">Draws on repeatable Execution · more leaders · Culture and Connection</div></div>'+
      '<div class="oc"><div class="oc-top"><span class="oc-name">Excellence</span><span class="oc-band '+oc.excellence.band+'">'+oc.excellence.band+'</span></div><p>'+esc(OUTCOME_LINE.excellence[oc.excellence.band])+'</p><div class="oc-axis">Draws on Execution · Culture · Relationships · standards held with candor</div></div>'+
      '</div>'));

    var traps=detectTraps(r.resp);
    if(traps.length){
      body.appendChild(el('<div class="section-h">A pattern worth watching</div>'));
      traps.forEach(function(t){ body.appendChild(el('<div class="trap"><h4>'+esc(t.name)+'</h4><p>'+esc(t.p)+'</p></div>')); });
    }

    body.appendChild(el('<div class="section-h">Where to focus next</div>'));
    body.appendChild(el('<div class="focus-card" style="border-left-color:'+STAGE_META[stageOfVal(r.resp[lowest])].hex+'"><h4>Start with your lowest area: '+RESP[lowest].name+'</h4><p>'+esc(RESP_ADVICE[lowest])+'</p></div>'));
    FOCUS[r.stage].forEach(function(f){
      body.appendChild(el('<div class="focus-card"><h4>'+esc(f.h)+'</h4><p>'+esc(f.p)+'</p><div class="cite">'+esc(f.cite)+'</div></div>'));
    });
    if(r.note){ body.appendChild(el('<div class="section-h">Your notes</div>')); body.appendChild(el('<div class="callout">'+esc(r.note)+'</div>')); }
  }

  /* ─── RESULTS ──────────────────────────────────────────────────── */
  function renderResults(body){
    var r=S.result; if(!r){ go('intro'); return; }
    renderReport(body,r,{saved:false});
    renderFocus(body,r);
    body.appendChild(printBtn());
    renderCompare(body);
    renderSaveBox(body);
    renderShare(body);
    var again=el('<div class="noprint" style="margin-top:20px;text-align:center"><button class="btn-link">Retake the check</button></div>');
    again.querySelector('button').onclick=function(){ resetSelf(); go('intro'); };
    body.appendChild(again);
  }

  function renderSaveBox(body){
    if(S.saved){
      var sb=el('<div class="save-box noprint"><div class="saved-note">✓ Saved to your account ('+esc(S.email)+').</div><p style="margin-top:8px">Open your account to see all your saved reports and track how your stage shifts over time.</p></div>');
      var g=el('<button class="btn btn-p" style="margin-top:12px">Go to your account →</button>');
      g.onclick=function(){ CACHE.results=null; go('account'); };
      sb.appendChild(g); body.appendChild(sb); return;
    }
    if(STORE.getAccount()){   // signed in; the save is on its way
      var sv=el('<div class="save-box noprint">'+(S.saveError?'<div class="err-msg">'+esc(S.saveError)+'</div><button class="btn btn-p" style="margin-top:12px">Try again</button>':'<p style="margin:0">Saving to your account…</p>')+'</div>');
      if(S.saveError) sv.querySelector('button').onclick=function(){ persistResult().then(render); };
      body.appendChild(sv); return;
    }
    var box=el('<div class="save-box noprint authbox"><h3>Save your result and track your progress</h3><p>Optional. A free account keeps this result, so you can compare it next time. The same account works in the Culture Portal. Already have one? Sign in.</p></div>');
    var host=el('<div></div>'); box.appendChild(host);
    authPanel(host,{ modes:['create','signin','reset'], mode:S.authMode, onMode:function(m){ S.authMode=m; },
      createLabel:'Create account and save', signinLabel:'Sign in and save',
      keep:keepResult, onDone:function(){} });
    body.appendChild(box);
  }

  /* ─── INVITE OTHERS: 360 feedback, or just a link ──────────────── */
  function renderShare(body){
    var box=el('<div class="save-box noprint share-box"><h3>Invite others</h3>'+
      '<p>The model is most useful in conversation. A leader who compares their own view with how others see them learns more deeply.</p>'+
      '<div class="share-opt"><h4>Request 360 feedback <span class="rec">recommended</span></h4><p>Create a feedback code and email your invitations. Others rate you on the same questions, without giving their names. You see your view next to theirs, how many have responded, and you can send reminders.</p><p><b>Who should rate you?</b> Ask people who have seen you at work in the last three months: people you manage, your peers, your manager, and others on your team. Invite a mix; people see different things. We don\u2019t ask raters who they are, so you will see everyone\u2019s answers together, and only once at least '+MIN_RATERS+' people have responded. Inviting 5 or more keeps it comfortable to be honest.</p><div class="share-btns" style="margin:0 0 8px"><button class="btn btn-p" id="rq">Request 360 feedback</button></div><div class="share-360" style="display:none"></div></div>'+
      '<div class="share-opt"><h4>Or just copy a link</h4><p>Anyone with the link can take the check for themselves, but it collects no feedback about you and you cannot track who responded.</p>'+
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="btn btn-ghost" id="cp">Copy link to share</button><span id="cpd" style="font-size:12px;color:#2E7D4F"></span></div></div></div>');
    var host=box.querySelector('.share-360');
    box.querySelector('#cp').onclick=function(){ var n=box.querySelector('#cpd'), url=pageUrl();
      try{ navigator.clipboard.writeText(url).then(function(){ n.textContent='Link copied. Paste it in an email, text, or message.'; },function(){ n.textContent=url; }); }catch(e){ n.textContent=url; } };
    box.querySelector('#rq').onclick=function(){
      if(!STORE.getAccount()){
        S.shareOpen=S.shareScroll=true;
        modal('Sign in to request 360 feedback',function(b,close){ authPanel(b,{modes:['signin','create','reset'],mode:'signin',keep:S.screen==='results'?keepResult:null,onDone:function(){ close(); }}); });
        return;
      }
      S.shareOpen=true; host.style.display=''; paint360(host);
    };
    body.appendChild(box);
    if((S.shareCode||S.shareOpen) && STORE.getAccount()){
      host.style.display=''; paint360(host);
      if(S.shareScroll){ S.shareScroll=false; setTimeout(function(){ try{ box.scrollIntoView({block:'start'}); }catch(e){} },0); }
    }
  }
  function paint360(host){
    host.innerHTML='<p class="hint">Loading…</p>';
    Promise.all([STORE.loadRequests(),STORE.loadResults()]).then(function(a){
      var reqs=a[0], results=a[1], base=S.lastResultId?results.filter(function(x){return String(x.id)===String(S.lastResultId);})[0]:null;
      base=base||results[0];
      host.innerHTML='';
      if(!base){ host.innerHTML='<div class="callout">Take the check first. Your result is what others’ ratings are compared against.</div>'; return; }
      var pick=el('<div class="fg"><label for="rq_pick">Feedback request</label><select id="rq_pick"></select></div>'), sel=pick.querySelector('select');
      sel.appendChild(el('<option value="">Create a new request</option>'));
      reqs.forEach(function(r){ sel.appendChild(el('<option value="'+esc(r.code)+'">'+esc(r.label)+' ('+esc(r.code)+')'+(r.closed?' · closed':'')+'</option>')); });
      if(S.shareCode && reqs.some(function(r){return r.code===S.shareCode;})) sel.value=S.shareCode;
      var dt=new Date(), nm='360 feedback, '+dt.toLocaleDateString(undefined,{month:'short',year:'numeric'});
      var form=el('<div class="share-new"><div class="share-new-row"><div class="fg"><label for="rq_label">Name</label><input type="text" id="rq_label" /></div><div class="fg"><label for="rq_code">Code</label><input type="text" id="rq_code" /></div></div><div class="fg"><label for="rq_base">Compare others with your result from</label><select id="rq_base">'+results.map(function(x){ return '<option value="'+esc(x.id)+'"'+(String(x.id)===String(base.id)?' selected':'')+'>'+esc(fmtDate(x.completed_at))+' \u00B7 '+esc(resultLine(x))+'</option>'; }).join('')+'</select></div><button class="btn btn-p" id="rq_go">Create request and invite people</button><div class="msg"></div></div>');
      form.querySelector('#rq_label').value=nm; form.querySelector('#rq_code').value=suggestCode((STORE.getAccount().name||'360').split(' ')[0]+' 360');
      form.querySelector('#rq_go').onclick=function(){
        STORE.createRequest(form.querySelector('#rq_label').value,form.querySelector('#rq_code').value,form.querySelector('#rq_base').value)
          .then(function(r){ S.shareCode=r.code; CACHE.requests=null; paint360(host); })
          .catch(function(e){ setMsg(form.querySelector('.msg'),'err-msg',e.message); });
      };
      var panel=el('<div></div>');
      function show(){
        panel.innerHTML=''; S.shareCode=sel.value; form.style.display=sel.value?'none':'';
        if(sel.value) mountInvites(panel,sel.value,true);
      }
      sel.onchange=show;
      host.appendChild(pick); host.appendChild(form); host.appendChild(panel); show();
    }).catch(function(e){ host.innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
  }
  function resultLine(x){ return IS_CEN?'Centeredness '+cenOf(x.cs).toFixed(1):x.stage+' stage, '+(+x.total).toFixed(1)+' of 5'; }
  function mountInvites(host,code,withResultsBtn){
    var h=el('<div></div>'), ph=el('<div></div>'), btn=null;
    host.appendChild(h); host.appendChild(ph);
    if(withResultsBtn){
      btn=el('<button class="btn btn-ghost" style="margin-top:6px" disabled title="Available once invitations are sent or responses arrive">View 360 results \u2192</button>');
      btn.onclick=function(){ S.f360=code; S.f360From=S.screen==='results'?'results':'account'; S.f360State=null; go('f360'); };
      ph.appendChild(btn);
    }
    invitePanel(h,{ code:code, onState:function(st){ if(btn){ var on=st.invites.length>0||st.responses>0; btn.disabled=!on; } } });
  }

  /* ─── ACCOUNT ──────────────────────────────────────────────────── */
  function renderAccount(body){
    var acc=STORE.getAccount();
    if(!acc){ go('intro'); return; }
    if((CACHE.results===null||CACHE.requests===null) && !S.loadingResults){
      S.loadingResults=true; body.appendChild(el('<p class="hint">Loading your account…</p>'));
      Promise.all([STORE.loadResults(),STORE.loadRequests()]).then(function(){ S.loadingResults=false; render(); })
        .catch(function(e){ S.loadingResults=false; body.innerHTML='<div class="callout" role="alert"><b>Your account didn’t load.</b> '+esc(e.message)+'</div>'; });
      return;
    }
    if(S.loadingResults){ body.appendChild(el('<p class="hint">Loading your account…</p>')); return; }
    var rows=STORE.getResults(), reqs=CACHE.requests||[];
    var head=el('<div class="acct-head"><div><div class="acct-hi">'+(acc.name?esc(acc.name.split(' ')[0]):'Welcome back')+'</div><div class="acct-email">'+esc(S.email)+'</div></div><div class="acct-actions"><button class="btn btn-p" id="new">Start a new check</button>'+'</div></div>');
    head.querySelector('#new').onclick=function(){ resetSelf(); go('survey'); };
    body.appendChild(head);

    var first=rows[rows.length-1], latest=rows[0];
      var mk=function(name,now,was){
        var d=+(now-was).toFixed(1), col=d>0.1?'var(--lead)':d<-0.1?'var(--do)':'var(--muted)', arrow=d>0.1?'↑':d<-0.1?'↓':'→', sign=d>0?'+':'';
        return '<div class="delta-chip"><span class="dn">'+name+'</span><span class="dv" style="color:'+col+'">'+now.toFixed(1)+' <span style="font-size:10px">'+arrow+' '+sign+d.toFixed(1)+'</span></span></div>';
      };
    var withCs=IS_CEN?rows.filter(function(x){return validCi(x.cs);}):[];
    if(withCs.length){
      body.appendChild(el('<div class="section-h">Your 6Cs and Centeredness</div>'));
      var ser=[{label:'Latest ('+fmtDate(withCs[0].completed_at)+')',vals:c6Of(withCs[0].cs).map(r1),color:'#1B3A5C'}];
      if(withCs.length>1) ser.push({label:'First ('+fmtDate(withCs[withCs.length-1].completed_at)+')',vals:c6Of(withCs[withCs.length-1].cs).map(r1),color:'#D4A017'});
      body.appendChild(radarBlock(ser,'Heart Cs read green, Bridge gold, Head blue. Centeredness, latest: '+cenOf(withCs[0].cs).toFixed(1)+'. The number under each C is your latest score.',cenOf(withCs[0].cs),true));
      if(withCs.length>1){
        var fc=withCs[withCs.length-1].cs, lc=withCs[0].cs, c6f=c6Of(fc), c6l=c6Of(lc);
        body.appendChild(el('<div class="delta-row">'+mk('Centered',cenOf(lc),cenOf(fc))+CS.map(function(c,i){ return mk(c.name,c6l[i],c6f[i]); }).join('')+'</div>'));
        body.appendChild(el('<p class="hint" style="margin:6px 0 0">Change in Centeredness and in each C since your first check.</p>'));
      }
    }
    if(!rows.length){
      body.appendChild(el('<div class="save-box" style="margin-top:18px"><p style="margin:0">No saved surveys yet. Start one to see your results here.</p></div>'));
    } else if(!IS_CEN){
      body.appendChild(el('<div class="section-h">Leadership Maturity over time</div>'));
      body.appendChild(trendSVGwrap(rows));
    }
    if(!IS_CEN&&rows.length>=2){
      var chips=mk('Maturity',+latest.total,+first.total)+
        RESP_ORDER.map(function(k){ return mk(RESP[k].name,latest.resp[k]||0,first.resp[k]||0); }).join('');
      body.appendChild(el('<div class="delta-row">'+chips+'</div>'));
      body.appendChild(el('<p class="hint" style="margin:6px 0 0">Change since your first check. Retest whenever you like; about every six months makes the change easy to see.</p>'));
    }

    body.appendChild(el('<div class="section-h">360 feedback</div>'));
    if(!reqs.length){ body.appendChild(el('<p class="hint">No feedback requests yet. Use “Request 360 feedback” below to ask others how they see your leadership.</p>')); }
    reqs.forEach(function(r){
      var card=el('<div class="rrow code-card"><div style="flex:1;min-width:200px"><div style="font-weight:700">'+esc(r.label)+(r.closed?' <span class="pill" style="background:#8C8472;margin-left:6px">Closed</span>':'')+'</div><div class="s"><code>'+esc(r.code)+'</code> · '+r.responses+' response'+(r.responses===1?'':'s')+(r.invited?' · '+r.invited+' invited':'')+' · created '+fmtDate(r.created)+'</div></div><div class="acct-actions"><button class="btn btn-ghost" data-a="inv">Invite and track</button>'+(S.confirmDel==='q:'+r.code?'<span style="font-size:12px;color:#8A5A2B">Remove this request and its responses?</span><button class="btn btn-ghost" data-a="yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost" data-a="no">Cancel</button>':'<button class="btn btn-ghost" data-a="del">Remove</button>')+'<button class="btn btn-p" data-a="view"'+((r.invited||r.responses)?'':' disabled')+'>View results</button></div><div class="inv-host" style="display:none;flex-basis:100%;margin-top:8px"></div></div>');
      card.style.cursor='default';
      var ih=card.querySelector('.inv-host'), built=false;
      card.querySelector('[data-a=inv]').onclick=function(){ var open=ih.style.display==='none'; ih.style.display=open?'':'none'; this.textContent=open?'Hide invitations':'Invite and track'; if(open&&!built){ built=true; mountInvites(ih,r.code,false); } };
      card.querySelector('[data-a=view]').onclick=function(){ S.f360=r.code; S.f360From='account'; S.f360State=null; go('f360'); };
      var dq=card.querySelector('[data-a=del]'); if(dq) dq.onclick=function(){ S.confirmDel='q:'+r.code; render(); };
      var yq=card.querySelector('[data-a=yes]'); if(yq) yq.onclick=function(){ STORE.deleteRequest(r.code).then(function(){ S.confirmDel=null; if(S.shareCode===r.code) S.shareCode=''; render(); }).catch(function(e){ S.confirmDel=null; alert(e.message); render(); }); };
      var nq=card.querySelector('[data-a=no]'); if(nq) nq.onclick=function(){ S.confirmDel=null; render(); };
      body.appendChild(card);
    });

    if(rows.length) body.appendChild(el('<div class="section-h">Your saved surveys</div>'));
    var list=el('<div class="svlist"></div>');
    rows.forEach(function(row){
      var m=STAGE_META[row.stage]||STAGE_META.Managing, topTag, minis;
      if(IS_CEN){
        var c6r=c6Of(row.cs);
        topTag='<span class="sv-stage" style="background:#1B3A5C">Centeredness</span> <span class="sv-total">'+cenOf(row.cs).toFixed(1)+' of 5</span>';
        minis=CS.map(function(c,i){ var v=c6r[i], pct=Math.max(8,Math.round(v/5*100));
          return '<div class="mini"><div class="mini-l">'+c.name.slice(0,4)+'</div><div class="mini-track"><div class="mini-fill" style="width:'+pct+'%;background:'+CS_GROUP[c.grp].color+'"></div></div><div class="mini-v">'+v.toFixed(1)+'</div></div>'; }).join('');
      } else {
        topTag='<span class="sv-stage" style="background:'+m.hex+'">'+row.stage+'</span> <span class="sv-total">'+(+row.total).toFixed(1)+' of 5</span>';
        minis=RESP_ORDER.map(function(k){
          var v=row.resp[k]||0, sm=STAGE_META[stageOfVal(v)], pct=Math.max(8,Math.round(v/5*100));
          return '<div class="mini"><div class="mini-l">'+RESP[k].name.slice(0,4)+'</div><div class="mini-track"><div class="mini-fill" style="width:'+pct+'%;background:'+sm.hex+'"></div></div><div class="mini-v">'+v.toFixed(1)+'</div></div>';
        }).join('');
      }
      var card=el('<div class="svcard"><div class="svcard-top"><div>'+topTag+'</div><span class="sv-date">'+fmtDate(row.completed_at)+'</span></div><div class="minis">'+minis+'</div><div class="svcard-foot">'+(S.confirmDel==='r:'+row.id?'<span style="font-size:12px;color:#8A5A2B">Remove this survey?</span><button class="btn btn-ghost sv-yes" style="color:#8A5A2B;border-color:#8A5A2B">Yes, remove</button><button class="btn btn-ghost sv-no">Cancel</button>':'<button class="btn btn-ghost sv-del">Remove</button><button class="btn btn-p sv-open">View results</button>')+'</div></div>');
      var so=card.querySelector('.sv-open'); if(so) so.onclick=function(){ S.viewReportId=row.id; go('report'); };
      var sd=card.querySelector('.sv-del'); if(sd) sd.onclick=function(){ S.confirmDel='r:'+row.id; render(); };
      var sy=card.querySelector('.sv-yes'); if(sy) sy.onclick=function(){ STORE.deleteResult(row.id).then(function(){ S.confirmDel=null; if(String(S.lastResultId)===String(row.id)) S.lastResultId=null; render(); }).catch(function(e){ S.confirmDel=null; alert(e.message); render(); }); };
      var sn=card.querySelector('.sv-no'); if(sn) sn.onclick=function(){ S.confirmDel=null; render(); };
      list.appendChild(card);
    });
    body.appendChild(list);
    renderCompare(body);
    renderShare(body);
  }

  /* Leader and team side by side, once this account has a team survey with results */
  function renderCompare(body){ if(!STORE.getAccount()) return; var h=el('<div></div>'); body.appendChild(h); comparePanel(h); }

  function renderSavedReport(body){
    var rows=STORE.getResults();
    var row=rows.filter(function(x){return String(x.id)===String(S.viewReportId);})[0]||rows[0];
    body.appendChild(backBtn('Back to your account',function(){ S.viewReportId=null; go('account'); }));
    if(!row){ body.appendChild(el('<p>That report could not be found. It may have been taken on another account.</p>')); return; }
    renderReport(body,row,{saved:true,dateLabel:fmtDate(row.completed_at,true)});
    renderFocus(body,row);
    body.appendChild(printBtn());
  }

  /* ─── 360 RESULTS (leader or administrator) ────────────────────── */
  /* The question behind a bar, row, or C: what it asks and what a 1, 3, and 5 look like. name = the leader, when raters' wording applies. */
  function qPopup(i,name){
    var rater=!!name, q=itemAt(i,rater), isC=i<NC;
    function t(x){ return rater?fill(x,name):x; }
    modal(t(q.title),function(b){
      b.parentNode.classList.add('hlg-q');
      b.innerHTML='<div class="hlg-q-note" style="margin:0 0 6px;font-weight:700;text-transform:uppercase;letter-spacing:.06em">'+(isC?'How '+(rater?'they inspire':'you inspire'):'Leadership Maturity')+'</div>'+
        '<div class="hlg-q-sub">'+esc(t(q.sub))+'</div>'+
        '<div class="hlg-q-an"><b>1</b><span>'+esc(t(q.a1))+'</span></div><div class="hlg-q-an"><b>3</b><span>'+esc(t(q.a3))+'</span></div><div class="hlg-q-an"><b>5</b><span>'+esc(t(q.a5))+'</span></div>'+
        '<div class="hlg-q-note">2 and 4 are the in-between points.</div>';
    });
  }
  function wireQ(container,name){
    container.querySelectorAll('.q-link').forEach(function(b){ b.onclick=function(e){ e.stopPropagation(); qPopup(+b.getAttribute('data-q'),name); }; });
  }

  function titleOfSlot(k){ k=+k; return k<NC?CI[k].title:QS[k-NC].title; }
  function exportF360(st,R){
    var self=st.self, rd=function(v){ return Math.round(v*10)/10; };
    var rows=[['Item','You','Others-Avg','Lowest','Highest','Spread']];
    if(IS_CEN) CI.forEach(function(it,i){ var vals=R.map(function(r){return r.cs[i];}), sp=spreadStats(vals); rows.push([it.code+' '+it.title,(self.cs&&self.cs[i])||'',rd(mean(vals)),sp.min,sp.max,rd(sp.sd)]); });
    else QS.forEach(function(q,i){ var vals=R.map(function(r){return r.answers[i]||0;}), sp=spreadStats(vals); rows.push([q.title,self.answers[i]||'',rd(mean(vals)),sp.min,sp.max,rd(sp.sd)]); });
    var resp=[['Response'].concat(IS_CEN?CI.map(function(c){return c.code+' '+c.title;}):QS.map(function(q,i){return (i+8)+'. '+q.title;})).concat(['Comments'])];
    R.forEach(function(r,i){ resp.push(['Rater '+(i+1)].concat(IS_CEN?r.cs:r.answers).concat([Object.keys(r.comments||{}).map(function(k){ return titleOfSlot(k)+': '+r.comments[k]; }).join(' | ')])); });
    sheet.download((IS_CEN?'centeredness':'maturity')+'-360-'+st.code+'.xlsx',[{name:'Summary',rows:rows},{name:'Responses',rows:resp}]);
  }

  function renderF360(body){
    var back=S.f360From==='results'?'Your results':'Your account';
    body.appendChild(backBtn(back,function(){ S.f360State=null; go(S.f360From==='results'&&S.result?'results':'account'); }));
    if(!S.f360State){
      body.appendChild(el('<p class="hint">Loading…</p>'));
      STORE.requestState(S.f360).then(function(st){ S.f360State=st; render(); }).catch(function(e){ S.f360=''; body.innerHTML='<div class="err-msg">'+esc(e.message)+'</div>'; });
      return;
    }
    var st=S.f360State, self=st.self, R=st.results, got=st.responses, n=R.length||got;   // no answers arrive until MIN_RATERS people have responded, only how many there are
    body.appendChild(el('<div><span class="chip" style="background:#1B3A5C;color:#fff">360 feedback</span> <span class="chip" style="background:'+(st.closed?'#8C8472':'#E2F0E3')+';color:'+(st.closed?'#fff':'#2C6B3C')+';margin-left:6px">'+(st.closed?'Closed':'Open')+'</span></div>'));
    body.appendChild(el('<div class="res-h">'+esc(st.label)+'</div>'));
    body.appendChild(el('<div class="res-sub">'+esc(st.leaderName)+' · code <code>'+esc(st.code)+'</code> · '+got+' response'+(got===1?'':'s')+(st.invites.length?' · '+st.invites.length+' invited':'')+'</div>'));

    var selfRow=function(){ return self?(IS_CEN?(validCi(self.cs)?'<div class="hint">Your own result: Centeredness <b>'+cenOf(self.cs).toFixed(1)+'</b>.</div>':''):'<div class="hint">Your own result: <b>'+self.stage+'</b> stage, '+(+self.total).toFixed(1)+' of 5.</div>'):''; };
    if(R.length<MIN_RATERS){
      body.appendChild(el('<div class="section-h">Results</div>'));
      body.appendChild(el('<div class="callout"><b>Results appear once '+MIN_RATERS+' people have responded.</b> '+got+' of '+MIN_RATERS+' so far. Until then nothing is shown about individual answers, so everyone can answer candidly.</div>'));
      body.appendChild(el(selfRow()));
      return;
    }
    if(got>R.length) body.appendChild(el('<div class="callout noprint"><b>Showing '+R.length+' of '+got+' answers.</b> New ones appear 3 at a time while the survey is open, so no one can be picked out. Close it to see them all.</div>'));
    var name=firstOf(st.leaderName);
    var avgQ,respO,totO,stO,respS,qStats,RC6,cStats,rResp,rStats={}, items=[];
    if(!IS_CEN){
      avgQ=QS.map(function(_,i){ return mean(R.map(function(r){return r.answers[i]||0;})); });
      respO=calcResp(avgQ); totO=avgOf(avgQ); stO=stageOfTotal(totO);
      respS=self.resp;
      qStats=QS.map(function(_,i){ return spreadStats(R.map(function(r){return r.answers[i]||0;})); });
      rResp=R.map(function(r){ return calcResp(r.answers); });
      RESP_ORDER.forEach(function(k){ rStats[k]=spreadStats(rResp.map(function(x){return x[k];})); });
      items=QS.map(function(q,i){ return {key:'q'+i,slot:NC+i,label:q.title,part:'Maturity',s:qStats[i]}; });
    } else {
      RC6=R.map(function(r){ return c6Of(r.cs); });
      cStats=CS.map(function(_,i){ return spreadStats(RC6.map(function(x){return x[i];})); });
      CS.forEach(function(c,i){ items.push({key:'c'+i,label:c.name,part:'6Cs',s:cStats[i]}); });
    }
    items.sort(function(a,b){ return b.s.sd-a.s.sd; });
    var topItems=items.filter(function(x){return x.s.sd>=HI_SD;}).slice(0,3), topSet={}; topItems.forEach(function(x){ topSet[x.key]=1; });

    var xp=el('<div class="noprint" style="margin:0 0 4px"><button class="btn btn-ghost" id="xl">Export spreadsheet</button></div>');
    xp.querySelector('#xl').onclick=function(){ exportF360(st,R); };
    body.appendChild(xp);

    var variationBlock=function(){
    body.appendChild(el('<div class="section-h">Where others differ most from each other</div>'));
    if(topItems.length){
      body.appendChild(el('<div class="callout var-callout"><b>Highest variation.</b> The average hides different experiences on these. Ask who sees it which way, by role or team, before you act on the average.<ul style="margin:8px 0 0 18px">'+topItems.map(function(x){ return '<li><b>'+(x.slot!=null?'<button type="button" class="q-link" data-q="'+x.slot+'">'+esc(x.label)+'</button>':esc(x.label))+'</b><span class="var-tag">'+x.part+'</span> answers ranged '+x.s.min.toFixed(1)+' to '+x.s.max.toFixed(1)+' (spread '+x.s.sd.toFixed(1)+')</li>'; }).join('')+'</ul></div>'));
    } else {
      body.appendChild(el('<div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Others agree closely.</b> No item varies much between raters, so the averages are a reliable read.</div>'));
    }
    body.appendChild(el('<p class="hint" style="margin:6px 0 0">Variation is how far apart raters’ answers are (standard deviation). A spread of '+HI_SD+' or more is flagged as high. The grey band on each bar shows the range of raters’ scores.</p>'));

    };
    if(IS_CEN) renderCsCompare(body,self.cs,R.map(function(r){return r.cs;}),cStats,topSet,name,variationBlock);
    else {
    variationBlock();
    body.appendChild(el('<div class="section-h">You and others</div>'));
    body.appendChild(el('<div class="matrix-wrap">'+matrixSVG(null,{you:+self.total,others:totO,dots:R.map(function(r){ return avgOf(r.answers); })})+
      '<div class="radar-legend"><span><i class="lg-dot" style="background:#1B3A5C"></i>You</span><span><i class="lg-dot" style="background:#7A4B1E"></i>Others-Avg ('+n+')</span><span><i class="lg-dot sm"></i>Each separate rating</span></div></div>'));
    body.appendChild(el('<div class="two"><div class="callout" style="background:#E6EDF4;border-color:#B5CFE2;color:#1B3A5C"><b>You: '+self.stage+' stage</b><br>'+(+self.total).toFixed(1)+' of 5</div><div class="callout"><b>Others: '+stO+' stage</b><br>'+totO.toFixed(1)+' of 5 (average of '+n+' responses)</div></div>'));

    body.appendChild(el('<div class="section-h">Your four responsibilities: you and others</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">Select a responsibility to see the questions behind it: your answer, the others’ average, the range, and the variation. Select a question to read it.</p>'));
    RESP_ORDER.forEach(function(k){
      var a=respS[k], b=respO[k], d=+(b-a).toFixed(1);
      var cls=Math.abs(d)<1?'close':d<0?'blind':'strong';
      var txt=Math.abs(d)<0.3?'Closely aligned':(d<0?'Others rate this '+Math.abs(d).toFixed(1)+' lower':'Others rate this '+d.toFixed(1)+' higher');
      var qrows=QS.map(function(q,i){ return {q:q,i:i,w:q.weights[k]}; }).filter(function(x){return x.w>0;}).sort(function(a,b){return b.w-a.w||a.i-b.i;}).map(function(x){
        var i=x.i, you=self.answers[i]||0, dq=avgQ[i]-you, col=Math.abs(dq)<1?'':dq<0?'#B3261E':'#2C6B3C', s=qStats[i];
        return '<tr class="'+(topSet['q'+i]?'var-hi':'')+'"><td><button type="button" class="q-link" data-q="'+(NC+i)+'">'+esc(x.q.title)+'</button></td><td style="color:#7B8590;white-space:nowrap">'+Math.round(x.w*100)+'%</td><td><b>'+(you||'—')+'</b></td><td><b style="color:'+col+'">'+avgQ[i].toFixed(1)+'</b></td><td style="color:#9AA3AB">'+s.min+'–'+s.max+'</td><td>'+spreadBar(s.sd)+'</td></tr>'; }).join('');
      var row=el('<div class="cmp-row rbar-row"><div class="cmp-head" role="button" tabindex="0" aria-expanded="false"><div class="cmp-top"><span class="rbar-name"><span class="chev">▸</span> '+RESP[k].name+(rStats[k].sd>=HI_SD?'<span class="var-tag">High variation</span>':'')+'</span><span class="rbar-right"><span class="cmp-gap '+cls+'">'+txt+'</span><span class="rbar-toggle">View questions</span></span></div>'+
        '<div class="cmp-bar"><span class="cmp-k">You</span><span class="cmp-track"><i style="width:'+Math.round(a/5*100)+'%;background:#1B3A5C"></i></span><b>'+a.toFixed(1)+'</b></div>'+
        '<div class="cmp-bar"><span class="cmp-k">Others-Avg</span><span class="cmp-track"><i style="width:'+Math.round(b/5*100)+'%;background:#D4A017"></i><span class="cmp-rng" style="left:'+(rStats[k].min/5*100)+'%;width:'+Math.max(1.5,(rStats[k].max-rStats[k].min)/5*100)+'%"></span></span><b>'+b.toFixed(1)+'</b><span class="cmp-rngtxt">range '+rStats[k].min.toFixed(1)+'–'+rStats[k].max.toFixed(1)+'</span></div></div>'+
        '<div class="rbar-q" hidden><table class="qt-table cmp-table"><tr><th>Question</th><th>Weight</th><th>You</th><th>Others-Avg</th><th>Range</th><th>Variation</th></tr>'+qrows+'</table></div></div>');
      var hd=row.querySelector('.cmp-head'), pn=row.querySelector('.rbar-q');
      var toggle=function(){ var open=pn.hasAttribute('hidden'); if(open) pn.removeAttribute('hidden'); else pn.setAttribute('hidden',''); hd.setAttribute('aria-expanded',open); row.classList.toggle('open',open); row.querySelector('.rbar-toggle').textContent=open?'Hide questions':'View questions'; };
      hd.onclick=toggle; hd.onkeydown=function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggle(); } };
      wireQ(row,name);
      body.appendChild(row);
    });

    /* the ten items, you next to others, the biggest gaps first */
    body.appendChild(el('<div class="section-h">Your ten items: you and others</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 14px">Sorted by the gap, the questions where others rate you lowest compared with your own view first. Select a question to read it.</p>'));
    QS.map(function(q,i){ return {q:q,i:i,you:self.answers[i]||0,o:avgQ[i]}; }).sort(function(x,y){ return (x.o-x.you)-(y.o-y.you); }).forEach(function(x){
      var d=+(x.o-x.you).toFixed(1), cls=Math.abs(d)<1?'close':d<0?'blind':'strong', sp=qStats[x.i];
      var txt=Math.abs(d)<0.3?'Closely aligned':(d<0?'Others rate this '+Math.abs(d).toFixed(1)+' lower':'Others rate this '+d.toFixed(1)+' higher');
      var row=el('<div class="cmp-row rbar-row"><div class="cmp-head"><div class="cmp-top"><span class="rbar-name"><button type="button" class="q-link" data-q="'+(NC+x.i)+'">'+esc(x.q.title)+'</button>'+(sp.sd>=HI_SD?'<span class="var-tag">High variation</span>':'')+'</span><span class="rbar-right"><span class="cmp-gap '+cls+'">'+txt+'</span></span></div>'+
        '<div class="cmp-bar"><span class="cmp-k">You</span><span class="cmp-track"><i style="width:'+Math.round(x.you/5*100)+'%;background:#1B3A5C"></i></span><b>'+(x.you||'—')+'</b></div>'+
        '<div class="cmp-bar"><span class="cmp-k">Others-Avg</span><span class="cmp-track"><i style="width:'+Math.round(x.o/5*100)+'%;background:#D4A017"></i><span class="cmp-rng" style="left:'+(sp.min/5*100)+'%;width:'+Math.max(1.5,(sp.max-sp.min)/5*100)+'%"></span></span><b>'+x.o.toFixed(1)+'</b><span class="cmp-rngtxt">range '+sp.min+'–'+sp.max+'</span></div></div></div>');
      wireQ(row,name);
      body.appendChild(row);
    });

    var blind=[], hidden=[];
    QS.forEach(function(q,i){ var you=self.answers[i]||0, o=avgQ[i]; if(you-o>=1) blind.push({i:i,you:you,o:o}); else if(o-you>=1) hidden.push({i:i,you:you,o:o}); });
    var li=function(list){ return '<ul style="margin:6px 0 0 18px">'+list.map(function(x){return '<li><button type="button" class="q-link" data-q="'+(NC+x.i)+'">'+esc(QS[x.i].title)+'</button> (you '+x.you+', others '+x.o.toFixed(1)+')</li>';}).join('')+'</ul>'; };
    if(blind.length||hidden.length){
      body.appendChild(el('<div class="two">'+
        '<div class="callout"><b>Possible blind spots</b><br><span style="font-size:12px">Others rate these at least a point lower than you do.</span>'+(blind.length?li(blind):'<p style="margin-top:6px">None.</p>')+'</div>'+
        '<div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Hidden strengths</b><br><span style="font-size:12px">Others rate these at least a point higher than you do.</span>'+(hidden.length?li(hidden):'<p style="margin-top:6px">None.</p>')+'</div></div>'));
    } else {
      body.appendChild(el('<div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33">Your view and others’ view line up closely: no item differs by a full point.</div>'));
    }

    /* The outcomes and the focus read from the others' average, with your own band alongside. */
    var ocO=outcomeReads({resp:respO,total:totO,answers:avgQ}), ocS=outcomeReads({resp:respS,total:+self.total,answers:self.answers});
    var ocCard=function(key,label,axis){ return '<div class="oc"><div class="oc-top"><span class="oc-name">'+label+'</span><span class="oc-band '+ocO[key].band+'">'+ocO[key].band+'</span></div><p>'+esc(OUTCOME_LINE[key][ocO[key].band])+'</p><div class="oc-axis">'+ocS[key].band+' · '+axis+'</div></div>'; };
    body.appendChild(el('<div class="section-h">What the four produce together, as others see it: Longevity, Scale, and Excellence</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 12px">These read from the others’ average on the four responsibilities. The band shown is what others’ ratings produce; your own band is noted under each.</p>'));
    body.appendChild(el('<div class="oc3">'+ocCard('longevity','Longevity','Execution · Vision · Culture · independence')+ocCard('scale','Scale','repeatable Execution · more leaders')+ocCard('excellence','Excellence','Execution · Culture · Relationships · candor')+'</div>'));
    var traps=detectTraps(respO);
    if(traps.length){
      body.appendChild(el('<div class="section-h">A pattern worth watching</div>'));
      traps.forEach(function(t){ body.appendChild(el('<div class="trap"><h4>'+esc(t.name)+'</h4><p>'+esc(t.p)+'</p></div>')); });
    }
    var lowestO=RESP_ORDER.slice().sort(function(a,b){return respO[a]-respO[b];})[0];
    body.appendChild(el('<div class="section-h">Where to focus next, based on the others’ average</div>'));
    body.appendChild(el('<div class="focus-card" style="border-left-color:'+STAGE_META[stageOfVal(respO[lowestO])].hex+'"><h4>Start with the lowest area others see: '+RESP[lowestO].name+'</h4><p>'+esc(RESP_ADVICE[lowestO])+'</p></div>'));
    FOCUS[stO].forEach(function(f){
      body.appendChild(el('<div class="focus-card"><h4>'+esc(f.h)+'</h4><p>'+esc(f.p)+'</p><div class="cite">'+esc(f.cite)+'</div></div>'));
    });
    }

    /* comments sit under the item they were written on, with no names */
    var bySlot={};
    R.forEach(function(r){ Object.keys(r.comments||{}).forEach(function(k){ var t=String(r.comments[k]||'').trim(); if(t) (bySlot[k]=bySlot[k]||[]).push(t); }); });
    var slots=Object.keys(bySlot).map(Number).sort(function(x,y){return x-y;});
    if(slots.length){
      body.appendChild(el('<div class="section-h">Comments</div>'));
      body.appendChild(el('<p class="hint" style="margin:0 0 10px">“What’s one thing '+esc(name)+' could start or keep doing?” Shown without names, grouped by item.</p>'));
      slots.forEach(function(k){ body.appendChild(el('<div class="cmts"><h4>'+esc(titleOfSlot(k))+'</h4>'+bySlot[k].map(function(t){return '<div class="cmt">'+esc(t)+'</div>';}).join('')+'</div>')); });
    }
    body.appendChild(el('<div class="section-h">Individual responses</div>'));
    body.appendChild(el('<p class="hint" style="margin:0 0 10px">In no particular order, so none can be matched to a person.</p>'));
    R.forEach(function(r,ri){
      var tot=IS_CEN?0:avgOf(r.answers), stg=IS_CEN?'':stageOfTotal(tot), sm=IS_CEN?{hex:'#1B3A5C'}:STAGE_META[stg], rr=IS_CEN?null:rResp[ri], cn=IS_CEN?cenOf(r.cs):0;
      var card=el('<div class="rcard"><div class="rrow nohover" style="margin:0;border:none;padding:0;cursor:default"><div><div style="font-weight:700">Anonymous</div></div><div class="acct-actions" style="align-items:center"><span class="pill" style="background:'+sm.hex+'">'+(IS_CEN?'Centered '+cn.toFixed(1):stg)+'</span><button class="btn btn-ghost" data-a="tog" style="padding:7px 12px;font-size:12px">View detail</button></div></div>'+
        '<div class="chips">'+(IS_CEN?CS.map(function(c,i){ return '<span style="color:'+CS_GROUP[c.grp].color+';background:#F4F1EA">'+c.name+' '+c6Of(r.cs)[i].toFixed(1)+'</span>'; }).join(''):RESP_ORDER.map(function(k){ var h=STAGE_META[stageOfVal(rr[k])].hex; return '<span style="color:'+h+';background:#F4F1EA">'+RESP[k].name+' '+rr[k].toFixed(1)+'</span>'; }).join('')+'<span style="color:#5B6570;background:#F4F1EA">Maturity '+tot.toFixed(1)+' of 5</span>')+'</div><div class="detail" style="display:none"></div></div>');
      card.querySelector('[data-a=tog]').onclick=function(){ var d=card.querySelector('.detail'), open=d.style.display==='none';
        if(open&&!d.innerHTML){
          var row=function(label,v,col){ return '<tr><td>'+esc(label)+'</td><td class="bar"><i style="width:'+(v/5*100)+'%;background:'+col+'"></i></td><td><b>'+v+'</b></td></tr>'; };
          d.innerHTML='<table class="qt-table">'+(IS_CEN?CI.map(function(c,i){ return row(c.title,r.cs[i],CS_GROUP[(CS.filter(function(x){return x.items.indexOf(i)>=0;})[0]||{grp:'bridge'}).grp].color); }).join(''):QS.map(function(q,i){ return row(q.title,r.answers[i]||0,'#1B3A5C'); }).join(''))+'</table>';
        }
        d.style.display=open?'':'none'; this.textContent=open?'Hide detail':'View detail'; };
      body.appendChild(card);
    });
    renderFocus(body,self,R);
    body.appendChild(printBtn());
  }

  /* ─── RATER FLOW (no login) ────────────────────────────────────── */
  function renderRaterIntro(body){
    var info=S.rater.info, name=raterName();
    if(!info){ body.appendChild(el('<p class="hint">Loading…</p>')); return; }
    if(info.error){ body.appendChild(el('<div class="callout"><b>That feedback code was not found.</b> Check the link in your invitation, or ask the person who invited you.</div>')); return; }
    if(info.mine){
      body.appendChild(el('<div class="callout"><b>This link is for the people giving you feedback.</b> Send it to them. To see how it’s going, open your account.</div>'));
      var ac=el('<div class="meta"><button class="btn btn-p">Go to your account</button></div>'); ac.querySelector('button').onclick=function(){ history.replaceState(null,'',pageUrl()); go('account'); }; body.appendChild(ac); return;
    }
    if(info.closed){
      body.appendChild(el('<div class="callout"><b>This feedback code is closed.</b> '+esc(name)+' has stopped collecting responses, so feedback cannot be given with this code. Check with '+esc(name)+' if you think this is a mistake.</div>'));
      var cr=el('<div class="closed-opts"><div class="closed-opt"><button class="btn btn-p" disabled>Start 360 Feedback</button><span>Not available: this code is closed.</span></div><div class="closed-opt"><button class="btn btn-p" id="sp">Start Personal Survey</button><span>Take the '+CHECK_NAME[CHECK]+' for yourself. Nothing is sent to '+esc(name)+'.</span></div></div>');
      cr.querySelector('#sp').onclick=function(){ try{ history.replaceState(null,'',pageUrl()); }catch(e){} S.rater=blankRater(); resetSelf(); go('survey'); };
      body.appendChild(cr); return;
    }
    body.appendChild(el('<h2 style="font-size:22px;font-weight:800;margin-bottom:6px">'+esc(name)+' asked for your feedback</h2>'));
    body.appendChild(el('<p class="res-para">Answer from what you have seen in the last three months. Rate each statement 1 to 5; choose 2 or 4 if '+esc(name)+' falls between two answers. '+esc(name)+' sees answers only once '+MIN_RATERS+' people have responded, without names.</p>'));
    var f=el('<div><button class="btn btn-p" id="rgo">Start</button> <span class="hint" style="margin-left:8px">'+NA+' questions · about '+MINUTES[CHECK]+' minutes · no sign-in needed</span></div>');
    f.querySelector('#rgo').onclick=function(){ S.rater.idx=0; go('rSurvey'); };
    body.appendChild(f);
  }
  function renderRaterDone(body){
    var name=raterName();
    body.appendChild(el('<h2 style="font-size:24px;font-weight:800;margin-bottom:6px">Thank you</h2>'));
    body.appendChild(el('<p class="res-para">Your feedback was added without your name. '+esc(name)+' sees results once '+MIN_RATERS+' people have responded.</p>'));
    body.appendChild(el('<div class="section-h">See where you stand</div>'));
    var other=IS_CEN?'mat':'cen';
    var offerTxt={ cen:'Eighteen questions, about seven minutes: how do you inspire, and how steady are you under pressure?', mat:'Ten questions, about four minutes: where does your time and energy go?' };
    var offer=el('<div class="offers"><div class="callout"><b>'+CHECK_NAME[other]+'</b><br><span style="font-size:13px">'+offerTxt[other]+'</span><p style="margin-top:8px"><a class="btn btn-p" href="'+PAGE[other]+'" style="text-decoration:none">Take it now</a></p></div><div class="callout" style="background:#DEE9F0;border-color:#B5CFE2;color:#175A87"><b>Team Culture Check</b><br><span style="font-size:13px">Twenty-four questions on heart and head. Run it for your whole team with a survey code.</span><p style="margin-top:8px"><a class="btn btn-p" href="/checks" style="text-decoration:none">Start Team Culture</a></p></div><div class="callout" style="background:#E2F0E3;border-color:#B9D8BC;color:#2C5A33"><b>Culture Portal</b><br><span style="font-size:13px">Turn your values into behaviors your team names, practices, and recognizes every week. Free for 30 days.</span><p style="margin-top:8px"><a class="btn btn-p" href="'+PORTAL+'" style="text-decoration:none">Explore the portal</a></p></div></div>');
    body.appendChild(offer);
  }

  /* ─── ONE FOCUS ─────────────────────────────────────────────────
     The one thing that can leave this page: what the leader picks to work on, as an action item in their portal.
     It carries no score and doesn't say where it came from. */
  function renderFocus(body,r,others){
    var c6=IS_CEN?c6Of(others?CI.map(function(_,i){ return mean(others.map(function(x){return x.cs[i];})); }):r.cs):null;
    var low=IS_CEN?c6.indexOf(Math.min.apply(null,c6)):0;
    var stage=IS_CEN?'':others?stageOfTotal(mean(others.map(function(x){return avgOf(x.answers);}))):r.stage;
    var acc=STORE.getAccount(), due=new Date(Date.now()+14*864e5).toLocaleDateString('en-CA');
    var box=el('<div class="save-box noprint focusbox"><h3>Choose one thing to work on</h3><p>One is enough. Your scores stay here'+(others?', and so does what others said':'')+'.</p>'+
      (IS_CEN?'<div class="fg"><label for="fo_c">Which C</label><select id="fo_c">'+CS.map(function(c,i){ return '<option value="'+i+'"'+(i===low?' selected':'')+'>'+c.name+(i===low?(others?', rated lowest':', your lowest'):'')+'</option>'; }).join('')+'</select></div>':'')+
      '<div class="fo-list" role="group" aria-label="Ideas"></div><div class="fg"><label for="fo_t">In your own words</label><input type="text" id="fo_t" maxlength="200" placeholder="Pick one above, or write your own" /></div><div class="fo-to"></div><div class="msg" role="status"></div></div>');
    var list=box.querySelector('.fo-list'), txt=box.querySelector('#fo_t'), to=box.querySelector('.fo-to'), msg=box.querySelector('.msg');
    function ideas(){
      var opts=IS_CEN?CS[+box.querySelector('#fo_c').value].build:FOCUS[stage].map(function(f){return f.h;}); list.innerHTML='';
      opts.forEach(function(o){ var b=el('<button type="button" class="pick" aria-pressed="false">'+esc(o)+'</button>'); b.onclick=function(){ txt.value=o; list.querySelectorAll('.pick').forEach(function(x){ x.classList.toggle('sel',x===b); x.setAttribute('aria-pressed',x===b); }); }; list.appendChild(b); });
    }
    if(IS_CEN) box.querySelector('#fo_c').onchange=ideas; ideas();
    var copy=function(){ var v=txt.value.trim(); if(!v) return setMsg(msg,'err-msg','Pick one, or write your own.'); navigator.clipboard.writeText(v).then(function(){ setMsg(msg,'ok-msg','Copied.'); },function(){ window.prompt('Copy this',v); }); };
    if(!acc||!acc.org){
      to.innerHTML='<p class="hint">'+(acc?'Action items live in the Culture Portal. You’re not in an organization there yet, so copy this to your own list.':'Sign in with a Culture Portal account to add it to your action items, or copy it to your own list.')+'</p><button class="btn btn-ghost">Copy it</button>';
      to.querySelector('button').onclick=copy; body.appendChild(box); return;
    }
    to.innerHTML='<div class="share-new-row"><div class="fg"><label for="fo_d">Due</label><input type="date" id="fo_d" value="'+due+'" /></div><div class="fg"><label for="fo_w">Who can see it</label><select id="fo_w"><option value="">Only me</option></select></div></div><p class="hint" id="fo_h"></p><button class="btn btn-p">Add to my action items</button>';
    var who=to.querySelector('#fo_w'), hint=to.querySelector('#fo_h'), add=to.querySelector('button');
    var say=function(){ hint.textContent=who.value?'Everyone on the team sees this one thing, and so can admins. They don’t see your scores or that it came from a check.':'Nobody else at '+acc.org.name+' sees it, not even admins.'; }; say(); who.onchange=say;
    myTeams(acc).then(function(ts){ ts.forEach(function(x){ who.appendChild(el('<option value="'+x.id+'">'+esc(x.name)+'</option>')); }); });
    add.onclick=function(){
      var title=txt.value.trim(); if(!title) return setMsg(msg,'err-msg','Pick one, or write your own.');
      add.disabled=true; add.textContent='Adding…';
      supabase.from('items').insert({ org_id:acc.org.id, kind:'commitment', title:title, owner_id:acc.id, created_by:acc.id, due_on:to.querySelector('#fo_d').value||null, level:who.value?'team':'private', team_id:who.value||null, body:who.value?'One thing I’m working on as a leader. Tell me how it’s going.':null }).select('id').single()
        .then(function(x){ var d=fail(x,'It couldn’t be added. Try again.'); to.innerHTML=''; msg.innerHTML='<div class="ok-msg">Added to your action items'+(who.value?' and shared with '+esc(who.options[who.selectedIndex].text):'')+'. <a href="/record/item/'+d.id+'">Open it in the portal</a></div>'; })
        .catch(function(e){ add.disabled=false; add.textContent='Add to my action items'; setMsg(msg,'err-msg',e.message); });
    };
    body.appendChild(box);
  }
  /* the teams they're on now */
  function myTeams(acc){
    return supabase.from('team_members').select('team_id').eq('org_id',acc.org.id).eq('user_id',acc.id).is('left_on',null).then(function(x){
      var ids=(x.data||[]).map(function(d){return d.team_id;}); if(!ids.length) return [];
      return supabase.from('teams').select('id, name').in('id',ids).eq('archived',false).order('name').then(function(y){ return y.data||[]; }); });
  }

  function renderSignIn(body){
    body.appendChild(backBtn('Back',function(){ go('intro'); }));
    signInPanel(body);
  }

  /* Small stage-over-time chart: the maturity average (1 to 5) with stage bands. */
  function trendSVGwrap(rows){
    var wrap=el('<div class="trend-wrap"></div>');
    var ordered=rows.slice().reverse();   // oldest first for left-to-right time
    var W=Math.max(300, ordered.length*70), H=120, pad=58, top=14, bot=H-24;
    var xs=function(i){ return ordered.length<2?W/2:pad+(i*(W-2*pad)/(ordered.length-1)); };
    var lo=1, hi=5;
    var ys=function(t){ var v=Math.max(lo,Math.min(hi,t)); return bot-((v-lo)/(hi-lo))*(bot-top); };
    var bands=[{a:lo,b:2.3,c:'#FCEBEB'},{a:2.3,b:3.8,c:'#FAEEDA'},{a:3.8,b:hi,c:'#EAF3DE'}];
    var svg='<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;height:auto;display:block" role="img" aria-label="Your maturity score over time">';
    bands.forEach(function(bd){ svg+='<rect x="0" y="'+ys(bd.b).toFixed(1)+'" width="'+W+'" height="'+(ys(bd.a)-ys(bd.b)).toFixed(1)+'" fill="'+bd.c+'" opacity="0.7"/>'; });
    [{n:'Doing',m:1.65,c:'#C0392B'},{n:'Managing',m:3.05,c:'#A9780F'},{n:'Leading',m:4.4,c:'#2E7D4F'}].forEach(function(b){ svg+='<text x="4" y="'+(ys(b.m)+3).toFixed(1)+'" font-size="9" font-weight="800" letter-spacing=".06em" fill="'+b.c+'" font-family="sans-serif" opacity=".85">'+b.n.toUpperCase()+'</text>'; });
    var path=ordered.map(function(r,i){ return (i?'L':'M')+xs(i).toFixed(1)+','+ys(r.total).toFixed(1); }).join(' ');
    svg+='<path d="'+path+'" fill="none" stroke="#1B3A5C" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    ordered.forEach(function(r,i){
      var m=STAGE_META[r.stage]||STAGE_META.Managing;
      var cx=xs(i), cy=ys(r.total);
      svg+='<circle cx="'+cx.toFixed(1)+'" cy="'+cy.toFixed(1)+'" r="5" fill="'+m.hex+'" stroke="#fff" stroke-width="1.5"/>';
      var ly=Math.max(top+10, cy-9);
      svg+='<text x="'+cx.toFixed(1)+'" y="'+ly.toFixed(1)+'" text-anchor="middle" font-size="11" font-weight="700" fill="'+m.hex+'" font-family="sans-serif" stroke="#fff" stroke-width="2.5" paint-order="stroke">'+(+r.total).toFixed(1)+'</text>';
      var d=new Date(r.completed_at).toLocaleDateString(undefined,{month:'short',day:'numeric'});
      svg+='<text x="'+cx.toFixed(1)+'" y="'+(H-6)+'" text-anchor="middle" font-size="9" fill="#9AA3AC" font-family="sans-serif">'+d+'</text>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    return wrap;
  }

  /* ─── MATRIX SVG (matches the source diagram) ─────────────────────*/
  function matrixSVG(r,extra){
    var pos = r?({Doing:0.20,Managing:0.52,Leading:0.80})[r.stage]:0;
    var m=r?STAGE_META[r.stage]:null;
    var L=70,Rt=470,T=54,B=384;
    var ax1=118,ay1=344, ax2=430,ay2=96;
    var mx=ax1+(ax2-ax1)*pos, my=ay1+(ay2-ay1)*pos;
    var cx=L, cy=B;
    // 360 plot: position along the arrow follows the maturity average
    function ap(total){ var q=Math.max(0.04,Math.min(0.96,0.06+0.88*(total-1)/4)); return [ax1+(ax2-ax1)*q, ay1+(ay2-ay1)*q]; }
    var xm='';
    if(extra){
      (extra.dots||[]).forEach(function(t,k){ var q=ap(t), o=((k%5)-2)*8; xm+='<circle cx="'+(q[0]+0.622*o).toFixed(1)+'" cy="'+(q[1]+0.783*o).toFixed(1)+'" r="4.5" fill="#fff" fill-opacity="0.92" stroke="#7A4B1E" stroke-width="1.6"/>'; });
      var oq=ap(extra.others), yq=ap(extra.you);
      xm+='<circle cx="'+oq[0].toFixed(1)+'" cy="'+oq[1].toFixed(1)+'" r="17" fill="#7A4B1E" opacity="0.16"/><circle cx="'+oq[0].toFixed(1)+'" cy="'+oq[1].toFixed(1)+'" r="8" fill="#7A4B1E" stroke="#fff" stroke-width="2.5"/>'+
          '<circle cx="'+yq[0].toFixed(1)+'" cy="'+yq[1].toFixed(1)+'" r="17" fill="#1B3A5C" opacity="0.16"/><circle cx="'+yq[0].toFixed(1)+'" cy="'+yq[1].toFixed(1)+'" r="8" fill="#1B3A5C" stroke="#fff" stroke-width="2.5"/>';
    } else {
      xm='<circle cx="'+mx.toFixed(1)+'" cy="'+my.toFixed(1)+'" r="17" fill="'+m.hex+'" opacity="0.16"/>'+
         '<circle cx="'+mx.toFixed(1)+'" cy="'+my.toFixed(1)+'" r="8" fill="'+m.hex+'" stroke="#fff" stroke-width="2.5"/>';
    }
    function arc(rad){ var sx=cx+rad, sy=cy, ex=cx, ey=cy-rad; return 'M '+sx+' '+sy+' A '+rad+' '+rad+' 0 0 0 '+ex+' '+ey; }
    return (
      '<svg class="matrix" viewBox="0 0 540 400" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Leadership maturity plot showing your position along the maturity arrow">'+
      '<rect x="'+L+'" y="20" width="'+(Rt-L)+'" height="26" rx="3" fill="#5C86AC"/>'+
      '<text x="'+((L+Rt)/2)+'" y="38" text-anchor="middle" font-size="14" font-weight="700" fill="#fff" font-family="sans-serif">Leadership Maturity</text>'+
      '<rect x="'+L+'" y="'+T+'" width="'+(Rt-L)+'" height="'+(B-T)+'" fill="#FBFCFD" stroke="#AFC4D8" stroke-width="1.5"/>'+
      // Both diagonals form an X; they run from the top corners of the Longevity/Scale/Excellence band.
      '<line x1="'+L+'" y1="'+(B-34)+'" x2="'+Rt+'" y2="'+T+'" stroke="#AFC4D8" stroke-width="1"/>'+
      '<line x1="'+L+'" y1="'+T+'" x2="'+Rt+'" y2="'+(B-34)+'" stroke="#AFC4D8" stroke-width="1"/>'+
      '<path d="'+arc(150)+'" fill="none" stroke="#8FB0CC" stroke-width="1.3" stroke-dasharray="7,4,2,4"/>'+
      '<path d="'+arc(300)+'" fill="none" stroke="#8FB0CC" stroke-width="1.3" stroke-dasharray="7,4,2,4"/>'+
      '<text x="270" y="86" text-anchor="middle" font-size="14" font-weight="700" fill="#2F5578" font-family="sans-serif">Culture</text>'+
      '<text x="270" y="104" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Motivation \u00b7 Creativity</text>'+
      '<text x="404" y="212" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Alignment</text>'+
      '<text x="404" y="228" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Purpose</text>'+
      '<text x="150" y="182" text-anchor="middle" font-size="14" font-weight="700" fill="#2F5578" font-family="sans-serif">Execution</text>'+
      '<text x="150" y="200" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Capabilities</text>'+
      '<text x="150" y="216" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Profit \u00b7 Products</text>'+
      '<text x="404" y="182" text-anchor="middle" font-size="14" font-weight="700" fill="#2F5578" font-family="sans-serif">Vision</text>'+
      '<text x="270" y="308" text-anchor="middle" font-size="10.5" fill="#5E7A96" font-family="sans-serif">Connection \u00b7 Advocates</text>'+
      '<text x="270" y="326" text-anchor="middle" font-size="14" font-weight="700" fill="#2F5578" font-family="sans-serif">Relationships</text>'+
      // Longevity + Scale band at the bottom inside the box; arcs continue through it.
      '<rect x="'+L+'" y="'+(B-34)+'" width="'+(Rt-L)+'" height="34" fill="rgba(255,255,255,0.55)" stroke="#AFC4D8" stroke-width="1"/>'+
      '<path d="'+arc(150)+'" fill="none" stroke="#8FB0CC" stroke-width="1.3" stroke-dasharray="7,4,2,4" clip-path="url(#hlgBand)"/>'+
      '<path d="'+arc(300)+'" fill="none" stroke="#8FB0CC" stroke-width="1.3" stroke-dasharray="7,4,2,4" clip-path="url(#hlgBand)"/>'+
      '<defs><clipPath id="hlgBand"><rect x="'+L+'" y="'+(B-34)+'" width="'+(Rt-L)+'" height="34"/></clipPath></defs>'+
      '<text x="270" y="'+(B-12)+'" text-anchor="middle" font-size="14" font-weight="700" fill="#2F5578" font-family="sans-serif">Longevity \u00B7 Scale \u00B7 Excellence</text>'+
      '<line x1="'+ax1+'" y1="'+ay1+'" x2="223" y2="278" stroke="#C0392B" stroke-width="17" stroke-linecap="round"/>'+
      '<line x1="219" y1="281" x2="330" y2="193" stroke="#D4A017" stroke-width="19" stroke-linecap="round"/>'+
      // Green LEAD segment ends a little short so the arrowhead polygon sits cleanly at the tip.
      '<line x1="326" y1="196" x2="424" y2="102" stroke="#2E7D4F" stroke-width="21" stroke-linecap="round"/>'+
      // Arrowhead: explicit triangle at the tip of the green line.
      '<polygon points="430,96 416.3,145.2 380.3,107.8" fill="#2E7D4F" stroke="none"/>'+
      '<text x="170" y="315" text-anchor="middle" font-size="11" font-weight="800" fill="#fff" font-family="sans-serif" transform="rotate(-38 170 315)">DOING</text>'+
      '<text x="274" y="241" text-anchor="middle" font-size="11" font-weight="800" fill="#fff" font-family="sans-serif" transform="rotate(-38 274 241)">MANAGING</text>'+
      '<text x="375" y="153" text-anchor="middle" font-size="11" font-weight="800" fill="#fff" font-family="sans-serif" transform="rotate(-38 375 153)">LEADING</text>'+
      // "You" label sits below-left of the marker so it never collides with the arrowhead.
      xm+
      '</svg>'
    );
  }

  /* a result taken before there was an account, held for whoever confirms the email */
  function keepResult(){ return S.result?{ kind:kind, answers:mine(S.result), comment:S.note||'', mix:S.result.mix||[] }:null; }

  /* ─── BOOT ─────────────────────────────────────────────────────── */
  adopt(auth.current());
  auth.onChange(function(u){
    adopt(u);
    if(S.screen==='password') return;   // it moves on by itself
    S.f360State=null;
    if(u){
      if(S.screen==='results' && S.result && !S.saved){ render(); persistResult().then(render); return; }
      if(S.screen==='signin') S.screen='account';
    } else {
      S.saved=false; S.saving=false; S.shareCode=''; S.shareOpen=false;
      if(['account','report','f360'].indexOf(S.screen)>=0) S.screen='intro';
    }
    render();
  });
  var fb=qsParam('code').trim().toLowerCase();
  if(qsParam('k')){
    S.link={ token:qsParam('k'), type:qsParam('kt')==='recovery'?'recovery':'invite', next:function(){ window.history.replaceState(null,'',PAGE[CHECK]); adopt(auth.current()); go('account'); } };
    S.screen='password';
  } else if(fb){
    /* someone answering, from an invitation: ?code=<code>&t=<token> */
    S.rater.code=fb; S.rater.token=qsParam('t'); S.screen='rIntro';
    STORE.publicInfo(fb).then(function(i){ if(elsewhere(i,fb,S.rater.token,true)) return; S.rater.info=i; if(!i.error&&!i.closed&&!i.mine) S.screen='rSurvey'; render(); }).catch(function(){ S.rater.info={error:true}; render(); });
  } else if(qsParam('account')) S.screen=auth.current()?'account':'signin';
  render();
}
