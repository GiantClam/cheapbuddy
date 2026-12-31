// Calls converge into one soft orb. Only one conversational turn is visible at a time.
function drawStudy(t){
  const dark='#11142e',lavender='#ddd9ff',cyan='#82f8fb'
  const take=ease((t-.15)*6),respond=ease((t-.43)*6)
  rect(-240,-135,480,270,0,dark)
  if(t<.32)each(3,i=>{
    const x=145*(i-1)*(1-take),y=(35*cos(i*3.1+6*t))*(1-take)
    at(x,y,1-take,0,()=>{
      rect(-62,-51,124,102,20,'#25284a','#565e84')
      text(['诊所来电','花店来电','餐厅来电'][i],0,-19,15,lavender)
      each(9,j=>{const h=3+14*abs(sin(t*40+j*.57+i));line(j*9-36,18-h,j*9-36,18+h,cyan,3)})
    })
  })
  if(take>0)at(0,-53*respond,take*(1-.5*respond),0,()=>{
    const r=50+6*sin(t*29)
    const f=g.createRadialGradient(-15,-16,0,0,0,r*1.8)
    for(const [v,c] of [[0,'#ffffff'],[.33,cyan],[.53,'#736cff'],[.68,'#736cff55'],[1,'#736cff00']])f.addColorStop(v,c)
    dot(0,0,r*1.8,f)
    each(3,i=>oval(0,0,r+12*sin(i+t*15),r+9*cos(i+t*14),null,'#bdddfbcc',1.6))
  })
  if(t>.48){
    const answer=t>=.72,phase=answer?(t-.72)/.28:(t-.48)/.24
    const q=ease(phase*3.6)
    at((answer?1:-1)*85*(1-q),20,1,0,()=>{
      g.globalAlpha=q
      rect(-138,-24,276,49,17,answer?cyan:lavender)
      text(answer?'助手   花店傍晚六点关门。':'来电   花店几点关门？',0,0,16,dark)
    })
    if(answer&&q>.8){
      rect(-68,70,136,30,15,null,cyan)
      text('查看通话摘要',0,85,13,cyan)
    }
  }
}
