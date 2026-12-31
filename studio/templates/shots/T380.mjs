// Keys reveal a shared voice capsule, then the transcript grows inside the editor.
function drawStudy(t){
  const paper='#f7f3e6',black='#191917',acid='#c0f456'
  rect(-240,-135,480,270,0,paper)
  const spread=ease((t-.31)*5),lift=ease((t-.51)*4)
  if(lift>0){
    rect(-163,-86,326,157*lift,13,'#fff','#dedcc8')
    if(lift>.6){
      text('语音输入',-134,-58,13,black,650,'left')
      const words='今天的海岸图集已经完成。'
      text(words.slice(0,floor((t-.64)*41))+'│',-134,-13,19,black,550,'left')
      text('录音中',130,25,11,black,550,'right')
    }
  }
  if(t>.23)at(0,76*lift,.3+.7*ease((t-.22)*6),0,()=>{
    g.shadowColor=acid;g.shadowBlur=14
    rect(-89,-25,178,50,25,black)
    g.shadowBlur=0
    each(39,i=>{const h=2+13*abs(sin(t*48+i*.32)*cos(i*.46));line(-76+i*4,-h,-76+i*4,h,acid,2)})
  })
  each(6,i=>{
    const y=-181*(1-ease((t-.033*i)*7))
    const x=(i-2.5)*54+(i<3?-275:275)*spread
    rect(x-25,y-20,50,51,8,'#adac98')
    rect(x-25,y-26,50,51,8,i===0?acid:'#fffefa',black)
    text('VOICE!'.charAt(i),x,y,19,black)
  })
}
