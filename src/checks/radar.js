// The spider graph of the six Cs, drawn for the leadership check and the Team Culture Check. Each gives its own axes
// ({name, color}, clockwise from the top). The default sizes are the leadership check's.

/* series: [{label, vals, color}]; the first is solid, the rest dashed.
   o.center: a score shown in the middle. o.showFirst: keep the first series' scores by the names when there are two.
   o.allScores: every series' score by the names. o.centered: false leaves the middle empty. */
export function radarSVG(axes, series, o) {
  o=o||{};
  var W=o.W||460,H=o.H||400,cx=W/2,cy=o.cy||H/2+6,R=o.R||128,N=axes.length,gap=o.gap||22,nameSize=o.nameSize||13,scoreSize=o.scoreSize||11;
  function ang(i){ return -Math.PI/2+i*2*Math.PI/N; }
  function pt(i,v){ var r=R*(Math.max(1,Math.min(5,v))-1)/4, a=ang(i); return [cx+r*Math.cos(a), cy+r*Math.sin(a)]; }
  var s='<svg class="matrix radar" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+(o.aria||'Spider graph of the six Cs')+'">';
  for(var ring=1;ring<=5;ring++){
    var pts=[]; for(var i=0;i<N;i++){ pts.push(pt(i,ring).map(function(n){return n.toFixed(1);}).join(',')); }
    s+='<polygon points="'+pts.join(' ')+'" fill="'+(ring===3?'#F8F6F1':'none')+'" stroke="#E4E1DA" stroke-width="'+(ring===5?1.4:1)+'"/>';
  }
  for(var j=0;j<N;j++){ var e=pt(j,5); s+='<line x1="'+cx+'" y1="'+cy+'" x2="'+e[0].toFixed(1)+'" y2="'+e[1].toFixed(1)+'" stroke="#E4E1DA"/>'; }
  [2,3,4,5].forEach(function(v){ s+='<text x="'+(cx+4)+'" y="'+(cy-R*(v-1)/4+3).toFixed(1)+'" font-size="8.5" fill="#B5BCC3">'+v+'</text>'; });
  if(o.centered!==false){
    if(o.center!=null) s+='<text x="'+cx+'" y="'+(cy-1)+'" text-anchor="middle" font-size="8.5" font-weight="700" letter-spacing=".08em" fill="#8A95A0">CENTERED</text><text x="'+cx+'" y="'+(cy+14)+'" text-anchor="middle" font-size="14" font-weight="800" fill="#1B3A5C">'+(+o.center).toFixed(1)+'</text>';
    else s+='<text x="'+cx+'" y="'+(cy+3)+'" text-anchor="middle" font-size="8.5" font-weight="700" letter-spacing=".08em" fill="#B5BCC3">CENTERED</text>';
  }
  series.forEach(function(se,si){
    var p=se.vals.map(function(v,i){ return pt(i,v).map(function(n){return n.toFixed(1);}).join(','); });
    s+='<polygon points="'+p.join(' ')+'" fill="'+se.color+'" fill-opacity="'+(si===0?0.2:0.14)+'" stroke="'+se.color+'" stroke-width="2.2" stroke-linejoin="round"'+(si>0?' stroke-dasharray="5,3"':'')+'/>';
    se.vals.forEach(function(v,i){ var q=pt(i,v); s+='<circle cx="'+q[0].toFixed(1)+'" cy="'+q[1].toFixed(1)+'" r="4.2" fill="'+se.color+'" stroke="#fff" stroke-width="1.5"/>'; });
  });
  axes.forEach(function(c,i){
    var a=ang(i), lx=cx+(R+gap)*Math.cos(a), ly=cy+(R+gap)*Math.sin(a)+4, anchor=Math.cos(a)>0.3?'start':Math.cos(a)<-0.3?'end':'middle';
    s+='<text x="'+lx.toFixed(1)+'" y="'+ly.toFixed(1)+'" text-anchor="'+anchor+'" font-size="'+nameSize+'" font-weight="800" fill="'+c.color+'">'+c.name+'</text>';
    var score=null;
    if(o.allScores&&series.length>1) score=series.map(function(se){ return '<tspan fill="'+se.color+'">'+(+se.vals[i]).toFixed(1)+'</tspan>'; }).join(' / ');
    else if(series.length===1||o.showFirst) score=(+series[0].vals[i]).toFixed(1);
    if(score!==null) s+='<text x="'+lx.toFixed(1)+'" y="'+(ly+scoreSize+2).toFixed(1)+'" text-anchor="'+anchor+'" font-size="'+scoreSize+'" font-weight="700" fill="#5B6570">'+score+'</text>';
  });
  return s+'</svg>';
}

/* One line per series, solid then dashed, as the shapes are drawn. Nothing for a single shape. */
export function radarLegend(series, esc) {
  return series.length>1?'<div class="radar-legend">'+series.map(function(se,si){return '<span><i style="display:inline-block;width:14px;height:0;border-top:3px '+(si?'dashed':'solid')+' '+se.color+';vertical-align:middle;margin-right:6px"></i>'+esc(se.label)+'</span>';}).join('')+'</div>':'';
}
