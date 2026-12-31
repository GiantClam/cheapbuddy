// One question fans out in parallel. The comparison preserves the original responses.
function drawStudy(t){
  const paper='#faf8f6',dark='#211d36',fine='#d2cedb',purple='#6741b1'
  const issue=ease(t*5),merge=ease((t-.43)*4.1),detail=ease((t-.69)*5)
  rect(-240,-135,480,270,0,paper)
  text('周末去哪儿看日落？',0,-103,21,dark,600,'center',300,'serif')
  const names=['助手甲','助手乙','助手丙'],answers=['海岸 · 灯塔','海岸 · 西码头','海岸 · 高坡']
  each(3,i=>{
    const x=(i-1)*138,y=1+66*merge
    g.save();g.globalAlpha=1-merge
    path([[0,-82],[0,-61],[x,-61],[x,-31]],purple,1.3)
    const tx=issue<.56?x*issue/.56:x,ty=issue<.56?-61:-61+30*(issue-.56)/.44
    dot(tx,ty,4,purple)
    path([[x,40],[x,75],[0,75],[0,92]],fine,1.2)
    g.restore()
    rect(x-63,y-28,126,61,7,'#fff',fine)
    text(names[i],x,y-11,11,purple)
    const response=answers[i]
    const typed=max(0,floor((t-.16)*34))
    text(response.slice(0,typed),x,y+11,13,dark,650)
  })
  if(merge>0)at(0,-35,1,0,()=>{
    g.globalAlpha=merge
    rect(-201,-34,402,73,8,'#fff',fine)
    rect(-200,-33,76,71,7,'#eee9fa')
    line(-200,2,200,2,fine)
    text('共同点',-162,-15,13,purple)
    text('都在海岸',30,-15,14,dark)
    text('不同点',-162,20,13,purple)
    each(3,i=>{
      const x=-70+i*106
      text(answers[i].split(' · ')[1],x,20,14,dark)
      if(i<2)line(x+53,3,x+53,36,fine)
    })
    if(detail>0)text('查看原回答',0,60,11,purple,500)
  })
}
