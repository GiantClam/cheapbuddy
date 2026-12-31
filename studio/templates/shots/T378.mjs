// The rising light shrinks into the submission arrow; the reply opens above the fixed input.
function drawStudy(t){
  const navy='#10275e',orange='#ff9753',ink='#172345'
  const lift=ease(t*3.7),open=ease((t-.245)*6),send=ease((t-.69)*9),reply=ease((t-.75)*5)
  rect(-240,-135,480,270,0,grad(0,-135,0,135,'#244482',navy,'#081536'))
  each(36,j=>{
    const x=22*j-385+16*sin(t*3)
    path([[0,-128],[x,146],[x+13,146]],null,1,grad(0,-135,0,119,'#ff955ccc','#ff90540a'))
  })
  if(reply===0)text('Sea Desk',0,-45,33,'#fff9ea',450,'center',190,'serif')
  if(open>0){
    const w=40+321*open
    rect(180-w,19,w,78,14,'#fff6ecf5')
    if(open>.92){
      each(3,i=>{
        const q=ease((t-.38-i*.066)*13)
        if(q>0)at(-122+88*i,43+14*(1-q),q,0,()=>{
          rect(-37,-12,74,24,12,'#d9e3f0')
          text(['视频','商品','邮件'][i],0,0,12,ink)
        })
      })
      text('整理拍摄清单'.slice(0,floor(max(0,t-.47)*32)),-158,76,15,ink,580,'left')
    }
  }
  const x=155*open,y=119-63*lift
  at(x,y,1-.68*lift,0,()=>{
    g.shadowColor=orange;g.shadowBlur=16-10*open
    dot(0,0,55-8*sin(send*Math.PI),orange)
    g.shadowBlur=0
    path([[0,27],[0,-23],[-20,-3],[0,-23],[20,-3]],ink,7)
  })
  if(reply>0){
    rect(-179,6-104*reply,358,104*reply,13,'#fffefa')
    if(reply>.72){
      text('海岸短片  ·  拍摄清单',-155,-71,16,ink,700,'left')
      text('01  商品近景       02  海岸全景',-155,-43,14,ink,520,'left')
      text('已整理 3 份引用',-155,-17,11,ink,500,'left')
    }
  }
}
