// The file follows the pointer up to release. Its aspect ratio then remains locked in the note.
function drawStudy(t){
  const drag=ease((t-.19)*3.55),open=ease((t-.47)*4.6),close=ease((t-.91)*11)
  const grey='#e5e4e3',ink='#191a1b'
  rect(-240,-135,480,270,0,'#111214')
  function bay(x,y,w){
    const h=.43*w
    g.save();rect(x,y,w,h,3,grad(x,y,x,y+h,'#91b9d6','#ffe5bf'));g.clip()
    dot(x+w*.71,y+h*.35,h*.14,'#ffeea0')
    rect(x,y+h*.6,w,h*.4,0,'#458490')
    path([[x,y+h*.68],[x+w*.15,y+h*.29],[x+w*.27,y+h*.45],[x+w*.39,y+h*.33],[x+w*.58,y+h*.68]],null,1,'#3d6159')
    each(4,i=>line(x+w*(.64+.03*i),y+h*(.65+i*.08),x+w*(.8-.04*i),y+h*(.65+i*.08),'#ecce9c',.9))
    g.restore()
  }
  if(close<1)at(0,-85*close,1-close,0,()=>{
    rect(-117,-112,234,116+111*open,9,'#fbfbfa')
    each(3,i=>dot(-103+i*10,-100,3,'#b8b8b8'))
    text('海湾行程',-95,-78,16,ink,700,'left')
    each(3,i=>{
      rect(-95,-61+i*18,10,10,2,null,'#8b8b8b')
      text(['确认渡轮时间','带上双筒望远镜','拍摄西岸日落'][i],-77,-56+18*i,12,ink,500,'left')
    })
    if(open>0)bay(-95,-4,190*open)
    if(t>.69)text('西岸观景台 · 日落前抵达'.slice(0,floor((t-.69)*80)),-95,93,11,ink,520,'left')
  })
  if(open<1||close>.7){
    const x=close>.7?171:171-259*drag,y=close>.7?-68:-68+68*drag
    bay(x-24,y-12,48)
    if(drag<.3||close>.7)text('西岸.png',x,y+23,10,grey)
    if(close===0)path([[x+10,y],[x+12,y+14],[x+16,y+10],[x+22,y+9]],ink,1,'#fff')
  }
}
