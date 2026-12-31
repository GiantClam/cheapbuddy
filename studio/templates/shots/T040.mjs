// Equal-area figures are constructed on a baseline, then tiled into alternating rows.
function drawStudy(t){
  const r=39,area=Math.PI*r*r,side=sqrt(area),base=sqrt(4*area/Math.sqrt(3)),h=base*Math.sqrt(3)/2
  const settle=ease(t*3),spread=ease((t-.53)*3)
  rect(-240,-135,480,270,0,'#f3ecd8')
  g.globalAlpha=.38*(1-spread)
  each(25,j=>line(-216+j*18,-100,-216+j*18,99,'#8a7d68'))
  each(12,i=>line(-216,-99+i*18,216,-99+i*18,'#8a7d68'))
  g.globalAlpha=1
  line(-190,57,190,57,'#292825',1.7)
  for(let j=-1;j<=1;j++)each(3,i=>{
    const u=.15+.85*ease(t*3.8-i*.24)
    const x=(i-1)*124
    at(x,57-19*spread+j*76*spread, (j?spread:1)*u*(1-.37*spread),0,()=>{
      if(i===0)dot(0,-r,r,'#c33728')
      if(i===1)rect(-side/2,-side,side,side,0,'#22477b')
      if(i===2)path([[-base/2,0],[0,-h],[base/2,0]],null,1,'#e8a711')
    })
  })
  if(t<.54)text('S  =  S  =  S',0,-70,19,'#272420',600)
}
