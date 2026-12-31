// The two quantities behind the headline are also the endpoints on the dated line.
function drawStudy(t){
  const curve=ease((t-.27)*3.2),card=ease((t-.61)*3.4),dark='#14171e',hot='#bcfc51'
  rect(-240,-135,480,270,0,t<.29?'#fffdf7':dark)
  const fg=t<.29?dark:hot
  at(-125*curve,-17-74*curve,1-.64*curve,0,()=>{
    text('+'+round(32*ease(t*4.2))+'%',0,0,95,fg,870)
    text('五日新增阅读量  ·  模拟',0,66,18,fg,550)
  })
  if(curve<=0)return
  g.save();g.globalAlpha=curve
  at(-64*card,26,1-.23*card,0,()=>{
    const series=[100,107,105,118,132]
    each(4,i=>line(-160,55-i*38,160,55-i*38,'#ffffff32'))
    const x=i=>i*76-152
    each(5,i=>text('12/'+(10+i),x(i),79,12,'#dbe2f5',500))
    g.save();rect(-161,-103,322*curve,174,0,null);g.clip()
    each(3,j=>path(seq(5,i=>[x(i),49-i*6-24*sin(i+2*j)]),'#76849a',1.2))
    path(series.map((v,i)=>[x(i),36-(v-100)*3.5]),hot,3.6)
    series.forEach((v,i)=>{
      const y=36-(v-100)*3.5
      dot(x(i),y,4,hot);text(String(v),x(i),y-14,13,hot)
    })
    g.restore()
  })
  g.restore()
  if(card>0)at(301-163*card,0,1,0,()=>{
    rect(-71,-77,142,154,4,'#fffdf7')
    text('样刊   /   12 月 14 日',0,-56,11,dark)
    line(-56,-42,56,-42,dark)
    text('本期阅读量',0,-17,15,dark)
    text('132',0,15,34,dark,800)
    text('首日 100 次',0,51,12,dark,500)
  })
}
