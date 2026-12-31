// Black and white typographic cuts, punctuated by one pink closing line.
function drawStudy(t){
  const k=min(2,floor(3*t)),u=t*3-k,paper='#fbfbf9',night='#121212'
  rect(-240,-135,480,270,0,k===1?paper:night)
  if(k===0)at(0,0,.65+.35*ease(u*1.3),-.3*(1-u),()=>{
    g.font='900 199px system-ui';g.textAlign='center';g.textBaseline='middle'
    g.lineWidth=2.2;g.strokeStyle=paper;g.strokeText('%',0,-2)
    for(const side of [-1,1])line(side*112,-65+110*u,side*158,-65+110*u,paper,2)
  })
  if(k===1){
    each(5,i=>text('BLACK FRIDAY',(i%2?1:-1)*17*cos(u*4),(i-2)*45,39,night,880,'center',401))
  }
  if(k===2){
    text('11.26',-98,0,52,paper,820)
    text('11.29',98,0,52,paper,820)
    line(-15,1,-15+30*ease(2.7*u),1,paper,2.4)
    const scale=ease((u-.13)*2.8)
    at(0,59,scale,0,()=>text('限时四天',0,0,16,'#ffa3c7',680))
  }
  text('活动日期演示',0,118,10,k===1?night:paper,500)
}
