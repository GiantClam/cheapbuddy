// The highlighter follows the torn clipping as its local coordinates rotate.
function drawStudy(t){
  const ink='#342e27',paper='#f3e7ce',red='#b22b1b'
  rect(-240,-135,480,270,0,'#b99e71')
  each(450,i=>line(rand(i)*480-240,rand(i+1)*270-135,rand(i)*480-238,rand(i+1)*270-135,'#79522d44'))
  const clip=ease((t-.25)*4),stamp=ease((t-.68)*7)
  at(-45*clip,0,1-.12*clip,-.07*clip,()=>{
    rect(-173,-98,346,199,2,'#5f453127')
    rect(-176,-101,346,199,2,'#ebdfc7')
    text('海 岸 晨 报',0,-76,24,ink,700,'center',230,'serif')
    line(-164,-54,156,-54,ink,2)
    each(3,k=>each(14,i=>rect(-163+k*108,-41+i*9,86+rand(i+k*99)*13,3,0,'#786652b0')))
  })
  if(clip>.01)at(35,6,clip,.1*clip,()=>{
    const corners=[...seq(28,i=>[-122+i*9,-44+rand(i)*8]),[123,43],...seq(28,i=>[122-i*9,46-rand(i+20)*8])]
    path(corners,'#cbbca1',1,paper)
    g.font='700 21px serif'
    const headline='灯塔重新开放',w=g.measureText(headline).width
    rect(-w/2-3,-17,(w+6)*ease((t-.46)*7),19,1,'#f8d430a6')
    text(headline,0,-10,21,ink,700,'center',200,'serif')
    text('虚构报道   /   剪报练习',0,21,12,ink,500)
    rect(-42,-53,84,23,0,'#f5d48999')
    line(-89,-33,-178,-89,red,1.4)
    dot(-89,-33,6,red);dot(-91,-35,2,'#ffbda0')
  })
  if(stamp>0)at(99,67,2-stamp,-.18,()=>{
    g.globalAlpha=stamp
    rect(-42,-17,84,34,2,null,red,3);text('样  稿',0,0,19,red)
  })
  rect(-240,-135,480*t,4,0,red)
  rect(-240,109,480,26,0,ink)
  text('NEWSWIRE    /    本地虚构报道演示',-212,121,11,paper,550,'left')
}
