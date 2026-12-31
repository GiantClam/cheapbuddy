// The output cannot complete before both independently timed resources are ready.
function drawStudy(t){
  const tone='#17634f',dark='#243336',fine='#9dbfb1'
  const grow=ease((t-.15)*4),pull=ease((t-.72)*3.8)
  rect(-240,-135,480,270,0,'#e3f4ec')
  const phrase='为潮汐画册配上旁白'
  at(0,-92*grow,1-.15*grow,0,()=>{
    rect(-143,-24,286,48,15,'#fff',fine)
    text(phrase.slice(0,min(phrase.length,1+floor(52*t)))+'│',0,0,18,dark)
  })
  if(grow>0)at(0,20,1.05-.17*pull,0,()=>{
    g.globalAlpha=grow
    const revised=t>=.49
    const progress=[ease((t-.22)*6),revised?ease((t-.49)*5):ease((t-.3)*7),ease((t-.69)*5.7)]
    for(let j=0;j<2;j++){
      const y=j?52:-52
      path([[-135,0],[-113,0],[-113,y],[-75,y]],fine,1.5)
      path([[44,y],[79,y],[79,0],[104,0]],progress[j]===1?tone:fine,1.8)
    }
    rect(-206,-17,72,34,6,dark);text('画册',-170,0,14,'#fff')
    each(3,i=>{
      const x=i===2?155:-16,y=[-52,52,0][i],q=progress[i]
      const changed=i===1&&revised&&q<1
      rect(x-54,y-23,108,46,9,'#fff',changed?'#e36a38':fine,changed?2:1)
      text(['横屏 16∶9',revised?'普通话旁白':'待换音轨',q===1?'合成完成':q>0?'合成中':'等待素材'][i],x,y-4,13,dark)
      line(x-39,y+12,x+39,y+12,'#e3e8e6',3)
      if(q>0)line(x-39,y+12,x-39+78*q,y+12,tone,3)
    })
    if(revised&&progress[1]<1)text('仅更换声音',-17,96,11,'#a73d16')
  })
}
