// The PACT matrix drawing: Heart runs left to right, Head bottom to top. Kept apart from team.js so it can be tested.

function wrap(text,max){ var words=text.split(' '),lines=[],cur=''; words.forEach(function(w){ if((cur+' '+w).trim().length>max&&cur){ lines.push(cur); cur=w; } else cur=(cur+' '+w).trim(); }); if(cur) lines.push(cur); return lines; }
export function matrixSVG(QUAD, esc, points, avgPt, activeQuad, zoneOn, youPt, earlier, labels){
  var cap=labels||{ aria:'PACT matrix: Heart (Connecting, Belonging, Coaching Care) horizontal, Head (Coaching Challenge, Accountability, Transparency) vertical',
    x:'HEART: PEOPLE-FIRST · CARE →', y:['HEAD: CHALLENGE · ACCOUNTABILITY','· TRANSPARENCY →'] };
  var W=420,H=330,L=64,R=14,T=14,B=64, pw=W-L-R, ph=H-T-B;
  function X(v){ return L+((Math.max(1,v)-1)/4)*pw; }
  function Y(v){ return T+(1-(Math.max(1,v)-1)/4)*ph; }
  var tx=X(3.5), ty=Y(3.5);
  var cells=[
    {x:L,y:T,w:tx-L,h:ty-T,name:'Mercenary',sub:'Efficient, but brittle'},
    {x:tx,y:T,w:W-R-tx,h:ty-T,name:'Elite',sub:'High performance for the right reasons'},
    {x:L,y:ty,w:tx-L,h:H-B-ty,name:'Decline',sub:'Losing people and results',wrap:13},   // left of the Stalled box
    {x:tx,y:ty,w:W-R-tx,h:H-B-ty,name:'Soulful',sub:'Great intention, poor follow-through',low:true}];
  var s='<svg class="matrix" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+cap.aria+'">';
  cells.forEach(function(c){
    var q=QUAD[c.name], on=(c.name===activeQuad);
    s+='<rect x="'+c.x+'" y="'+c.y+'" width="'+c.w+'" height="'+c.h+'" rx="8" fill="'+(on?q.fill:q.light)+'" stroke="'+(q.pale?'#EBD3D3':'#fff')+'" stroke-width="'+(q.pale?1.5:3)+'"/>';
    var lines=wrap(c.sub,c.wrap||Math.floor((c.w-24)/5.1));
    // Soulful reads from the bottom of its cell: scores just short of 3.5 on Head are common, and their dots sit at its top.
    var cx=c.x+14, cy=c.low?c.y+c.h-30-(lines.length-1)*12:c.y+26;
    s+='<text x="'+cx+'" y="'+cy+'" font-size="14" font-weight="800" fill="'+(on&&!q.pale?'#fff':q.ink)+'">'+(c.label||c.name)+'</text>';
    lines.forEach(function(line,li){ s+='<text x="'+cx+'" y="'+(cy+16+li*12)+'" font-size="9.5" fill="'+(on&&!q.pale?'#fff':'#5B6570')+'">'+line+'</text>'; });
  });
  s+='<rect x="'+X(2)+'" y="'+ty+'" width="'+(tx-X(2))+'" height="'+(Y(2)-ty)+'" rx="5" fill="rgba(180,150,60,'+(zoneOn?'.3':'.07')+')" stroke="'+(zoneOn?'#5E4310':'#96732D')+'" stroke-width="'+(zoneOn?2.2:1.2)+'" stroke-dasharray="4,3"/>';
  s+='<text x="'+((X(2)+tx)/2)+'" y="'+(Y(2)-8)+'" text-anchor="middle" font-size="'+(zoneOn?12:10.5)+'" font-style="italic" font-weight="'+(zoneOn?800:700)+'" fill="'+(zoneOn?'#5E4310':'#785514')+'">Stalled</text>';
  s+='<text x="'+(L+pw/2)+'" y="'+(H-30)+'" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="#4E9055">'+cap.x+'</text>';
  // Two lines: on one, this caption is longer than the plot is tall.
  [[cap.y[0],15],[cap.y[1],28]].forEach(function(line){
    s+='<text transform="rotate(-90,'+line[1]+','+(T+ph/2)+')" x="'+line[1]+'" y="'+(T+ph/2)+'" text-anchor="middle" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="#3E99D2">'+line[0]+'</text>';
  });
  [1,3.5,5].forEach(function(v){ s+='<text x="'+X(v)+'" y="'+(H-B+14)+'" text-anchor="middle" font-size="9" fill="#9AA3AB">'+v+'</text><text x="'+(L-6)+'" y="'+(Y(v)+3)+'" text-anchor="end" font-size="9" fill="#9AA3AB">'+v+'</text>'; });
  (earlier||[]).forEach(function(pt){ s+='<circle cx="'+X(pt.heart)+'" cy="'+Y(pt.head)+'" r="6.5" fill="#fff" fill-opacity=".9" stroke="#A1742C" stroke-width="2"><title>'+esc(pt.label||'Earlier average')+'</title></circle>'; });
  points.forEach(function(pt){ s+='<circle cx="'+X(pt.heart)+'" cy="'+Y(pt.head)+'" r="4.5" fill="#A1742C" fill-opacity=".5" stroke="#fff" stroke-width="1.5"/>'; });
  if(avgPt){ var cx=X(avgPt.heart), cy=Y(avgPt.head);
    s+='<circle cx="'+cx+'" cy="'+cy+'" r="13" fill="#D5AF66" fill-opacity=".35"/><circle cx="'+cx+'" cy="'+cy+'" r="7" fill="#A1742C" stroke="#fff" stroke-width="2.5"/>'; }
  if(youPt){ var yx=X(youPt.heart), yy=Y(youPt.head);
    s+='<circle cx="'+yx+'" cy="'+yy+'" r="13" fill="#1B3A5C" fill-opacity=".18"/><circle cx="'+yx+'" cy="'+yy+'" r="7" fill="#1B3A5C" stroke="#fff" stroke-width="2.5"/>'; }
  return s+'</svg>';
}
