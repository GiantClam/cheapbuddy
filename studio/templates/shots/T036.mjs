// One grid, one typeface and one accent. Each piece snaps to an actual modular baseline.
function drawStudy(t){
  const red='#e53324',dark='#18181b',paper='#faf8f3'
  rect(-240,-135,480,270,0,paper)
  each(7,i=>line(-201+i*67,-104,-201+i*67,104,'#dfdcd6'))
  each(5,i=>line(-201,-104+i*52,201,-104+i*52,'#dfdcd6'))
  const motion=ease(t*2.1),align=ease((t-.44)*2.45)
  const labels=['FORM','FOLLOWS','ORDER']
  each(3,i=>{
    const a=ease(motion*1.4-i*.17),x=-201+(i===1?134:0)*align
    const y=-76+i*69-i*16*align
    text(labels[i],x,y,65-29*a,i===1?red:dark,800,'left',i===1?260:345)
    if(i===2)rect(-201,y+25,(140+262*align),6,0,red)
  })
  if(t>.6)text('01     02     03',197,84,12,dark,650,'right')
}
