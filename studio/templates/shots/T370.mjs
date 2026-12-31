// The same four members reappear beneath fixed directory headings.
function drawStudy(t){
  const base='#fdfdfb',dark='#191919',cut='#d95822'
  const names=['小乔','阿林','阿宁','晓晴'],jobs=['摄影','编排','插画','校对']
  rect(-240,-135,480,270,0,base)
  if(t<.37){
    const fade=1-ease((t-.3)*14)
    at(0,0,fade,0,()=>{
      text('寻找伙伴',0,-16,26,dark);text('山海企划',0,17,25,cut)
      each(4,i=>{
        const s=ease((t-i*.057)*12)
        const x=(i%2?145:-145),y=i<2?-73:36
        at(x,y,s,0,()=>{
          face(0,-9,.77,0,i%2?cut:'#468391')
          text(names[i]+' · '+jobs[i],0,35,11,dark)
        })
      })
    })
    return
  }
  const submit=ease((t-.55)*9),y=-98*submit
  rect(-151,y-16,302,32,16,base,'#d3d2ca')
  text('山海企划成员'.slice(0,1+floor(35*(t-.37))),-133,y,13,dark,550,'left')
  dot(126,y,7,null,cut,2);line(131,y+5,136,y+10,cut,2)
  if(submit<.97)return
  text('来源  /  项目通讯录',-144,-63,11,cut,600,'left')
  line(-151,-51,151,-51,'#ddd')
  for(const [j,s] of ['成员','工作','团队'].entries())text(s,-90+100*j,-38,11,dark)
  rect(-151,-23,302,144,0,null);g.clip()
  each(4,i=>{
    const y=-6+35*i+108*(1-ease((t-.65)*3.3))
    face(-129,y-3,.39,0,i%2?cut:'#468391')
    text(names[i],-90,y,12,dark)
    text(jobs[i],10,y,12,dark)
    text('山海企划',110,y,11,dark,500)
    line(-151,y+17,151,y+17,'#e6e4e0')
  })
}
