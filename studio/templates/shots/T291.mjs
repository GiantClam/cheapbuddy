// Independent faces settle from above and share a damped rotation after each impact.
function drawStudy(t){
  const ink='#1f2034',paper='#fefdfb'
  rect(-240,-135,480,270,0,paper)
  const vanish=ease((t-.81)*8)
  const scale=1.38-.73*ease(t*1.45)
  line(-115,91,115,91,ink,1.6)
  if(vanish<1)at(0,90,scale*(1-vanish),0,()=>{
    let wobble=0
    for(let j=0;j<4;j++){
      const hit=t-(j*.175+.16)
      if(hit>0)wobble+=.13*cos(61*hit)*Math.exp(-13*hit)
    }
    g.rotate(wobble)
    each(4,i=>{
      const u=ease((t-i*.175)/.16),x=(i%2?1:-1)*6,y=-34-i*67-(1-u)*450
      at(x,y,1,-wobble*.45,()=>{
        dot(0,0,34,['#ffb338','#638cd8','#da7a97','#64b6a0'][i],ink,2)
        each(2,j=>oval(j?11:-11,-5,3,i===2?2:6,ink))
        if(i%2)oval(0,12,6,8,null,ink,2)
        else {g.beginPath();g.arc(0,5,11,.18,Math.PI-.18);paint(null,ink,2)}
      })
    })
  })
  if(vanish>.5)text('四人协作示意',0,0,24,ink)
}
