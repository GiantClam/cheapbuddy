// The same document connects to two distinct distribution dialogs, then to one reader.
function drawStudy(t){
  const dark='#0f3f38',a='#28896e',b='#1d6bb1',lineColor='#b5cfc8'
  const finish=ease((t-.65)*3.5),current=min(1,floor(t*3.05))
  rect(-240,-135,480,270,0,'#ecf5f0')
  text('分发同一份图册',0,-105,20,dark,700)
  const source=-140-31*finish
  rect(source-38,-53,76,105,6,'#fff',lineColor)
  rect(source-30,-42,60,54,2,'#bedbcc')
  dot(source+12,-28,8,'#f8b45b')
  path([[source-30,12],[source-8,-21],[source+7,0],[source+30,-8],[source+30,12]],null,1,dark)
  text('海湾图册',source,29,12,dark)
  for(const i of [0,1]){
    const h=(i?1:-1),tone=i?b:a
    const k=current===i?1-finish:0,p=ease((t-i*.32)*4)
    const y=h*(57-36*k),x=56-68*finish
    g.save();g.globalAlpha=current===i||finish>.15?1:.4
    path([[source+38,0],[source+58,0],[source+58,y],[x-50,y]],tone,1.4)
    if(finish>.08)path([[x+54,y],[100,y],[100,0],[135,0]],tone,1.4)
    rect(x-57-46*k,y-14-24*k,114+92*k,28+48*k,7,'#fff',tone)
    text(i?'本机导出':'共享给团队',x,y-18*k,13,tone)
    if(k>.65){
      text(i?'文件类型   PDF':'权限   仅供查看',x-18,y+10,12,dark,500)
      rect(x+58,y+3,29,15,8,p>.64?tone:lineColor)
      dot(x+66+p*13,y+10.5,5,'#fff')
      line(x-76,y+27,x-76+153*p,y+27,tone,2)
    }
    g.restore()
  }
  if(finish>0)at(165,0,finish,0,()=>{
    rect(-30,-22,60,44,7,dark);text('阅读',0,0,14,'#fff')
  })
}
