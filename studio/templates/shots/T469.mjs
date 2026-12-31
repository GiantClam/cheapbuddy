// Neon tube outlines and a rotating coin appear over the unlit grid.
function drawStudy(t){
  const red='#ff3645',milk='#fff9eb',night='#101119'
  rect(-240,-135,480,270,0,night)
  grid(22,'#41415268')
  g.shadowBlur=10;g.shadowColor=red
  const glow=(s,y,size,c,filled=false)=>{
    g.shadowColor=c
    g.font='900 '+size+'px system-ui';g.textAlign='center';g.textBaseline='middle'
    g.strokeStyle=c;g.lineWidth=1.6
    if(filled){g.fillStyle=c;g.fillText(s,0,y)}
    else g.strokeText(s,0,y)
  }
  at(0,-37,.78+.22*ease(t*4),-.06,()=>{
    glow('BLACK',-13,61,milk)
    glow('week',32,39,red,true)
  })
  at(-156,16+8*cos(t*TAU),1,-.24,()=>{
    g.shadowColor=red
    path([[-29,-23],[29,-23],[36,35],[-36,35],[-29,-23]],red,3)
    g.beginPath();g.arc(0,-21,16,Math.PI,TAU);paint(null,milk,3)
    path([[-14,3],[0,16],[15,-4]],milk,2.5)
  })
  at(151,-53,1,.18*sin(t*12),()=>{
    path([[4,-37],[-24,5],[-4,4],[-13,39],[22,-9],[3,-8],[12,-37],[4,-37]],red,3)
  })
  at(168,40,1,.3,()=>{
    g.scale(.22+.78*abs(cos(t*TAU)),1);dot(0,0,24,null,milk,2.6);text('¥',0,1,24,red)
  })
  if(t>.21)at(0,51,.3+.7*ease((t-.21)*5),0,()=>glow('− 25 %',0,33,milk,true))
  g.shadowBlur=0
  if(t>.46)text('11.29  截止  /  活动演示',0,99,13,milk,600)
  else text('活动演示',0,99,13,milk,600)
}
