// The device and camera stay fixed. Only the rows of the display move.
function drawStudy(t){
  rect(-240,-135,480,270,0,grad(-150,-90,155,135,'#2a2827','#969495'))
  oval(6,101,190,9,'#18191a52')
  rect(-153,-110,306,193,11,'#171719','#d0cecf',2)
  rect(-144,-99,288,166,2,'#262629')
  dot(0,-104,1.8,'#e5e5e4')
  path([[-153,82],[153,82],[185,100],[-185,100]],'#e2e0de',1,grad(0,82,0,100,'#6f6d71','#e6e4df'))
  rect(-185,100,370,4,2,'#68666b')
  rect(-38,87,76,9,3,'#9b999d','#dad8d5')
  const words=['DEMO','黑色星期五','−15%']
  const stage=min(2,floor(t*3)),p=t*3-stage
  g.save();rect(-144,-99,288,166,2,null);g.clip()
  for(let j=-1;j<=0;j++){
    const word=words[stage+j]
    if(!word)continue
    each(word.length,i=>{
      const y=-23+12*sin(11*p-.9*i)
      const rise=ease(p*3.2-i*.12)
      at((i-(word.length-1)/2)*48,y+(j?-rise:1-rise)*130,1,.18*cos(11*p-.9*i),()=>{
        text(word[i],0,0,41,stage+j===2?'#f0b234':'#faf9f3',850)
      })
    })
  }
  text('折扣演示 · 非实际报价',0,45,11,'#eaeaea',500)
  g.restore()
}
