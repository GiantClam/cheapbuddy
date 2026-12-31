// Two independently framed still-life illustrations slide under taped paper edges.
function drawStudy(t){
  const paper='#f5f0e7',ink='#292820'
  rect(-240,-135,480,270,0,paper)
  each(1600,i=>{const x=rand(i)*480-240,y=rand(i+41)*270-135;line(x,y,x+3,y+1,'#473e2512',.7)})
  function photo(x,y,angle,draw){
    at(x,y,1,angle,()=>{
      rect(-64,-69,140,158,1,'#69513829');rect(-70,-75,140,158,1,'#fffdf8')
      g.save();rect(-64,-69,128,128,0,null);g.clip();draw();g.restore()
      rect(-20,-81,40,14,0,'#bda9898a')
    })
  }
  const intro=ease(.15+t*3)
  photo(-136-180*(1-intro),-8,-.13+.06*t,()=>{
    rect(-64,-69,128,128,0,grad(-64,-32,64,38,'#b57e4b','#e3bf92'))
    each(9,i=>line(i*18-90,-70,i*18-34,68,'#541e0b22'))
    dot(-4,2,50,'#6c361950');dot(-9,-4,50,'#e5dfcd')
    oval(24,-17,14,9,null,'#fff9eb',6)
    dot(-10,-6,32,'#fcf5e9');dot(-10,-6,26,'#713b1b')
    for(const d of [-1,1])each(5,i=>at(-10+d*6,-17+6*i,1,d*.85,()=>oval(0,0,3,9-i*.8,'#efdcb7')))
    line(-10,-24,-10,12,'#efdcb7',1.4)
  })
  const reveal=ease((t-.21)*3.6)
  photo(4,12+210*(1-reveal),.095+.07*(1-reveal),()=>{
    rect(-64,-69,128,128,0,grad(-35,-20,54,59,'#a6b196','#e4dbc1'))
    path([[-62,-69],[40,-69],[-64,30]],null,1,'#fff0bf50')
    rect(-64,30,128,29,0,'#947957')
    oval(9,40,44,5,'#271e1733')
    line(-5,17,-6,-44,'#465333',2.5)
    for(let d of [-1,1])each(3,i=>at(-6+d*(14+i),-31+i*16,1,.99*d,()=>oval(0,0,8,20,['#6f7a42','#41604a','#304635'][i])))
    path([[-11,6],[0,6],[4,15],[17,19],[14,40],[-24,40],[-26,18],[-15,14]],null,1,'#e8d2ad')
    each(4,i=>line(-18,24+i*3,10,24+i*3,'#b48864'))
  })
  const y=12*(1-ease((t-.43)*4))
  text('BLACK',149,-33+y,23,ink,400)
  text('FRIDAY',149,-4+y,23,ink,400)
  line(100,19,100+98*ease(t*2),19,ink,.8)
  text('生活选集',149,39,13,ink,450)
  text('自绘插图  /  活动演示',209,113,10,ink,450,'right')
}
