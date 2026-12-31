// Labels are attached to their branch. Zooming out reveals two sibling networks.
function drawStudy(t){
  const paper='#f9f9fd',navy='#18264c',c='#326cea'
  rect(-240,-135,480,270,0,paper)
  const zoom=ease((t-.53)*2.8)
  at(-34*zoom,0,1.08-.61*zoom,0,()=>{
    for(const row of [-1,0,1]){
      at(0,row*191,1,0,()=>{
        line(40,0,237,0,c,2.5)
        each(3,i=>{
          const y=(i-1)*46
          const branch=new Path2D('M-103,'+y+' C-23,'+y+' -54,0 40,0')
          g.strokeStyle=navy;g.lineWidth=2;g.stroke(branch)
          const length=ease((t-.04*i)*2.7)
          const dist=length*length*(3-2*length)
          dot(-103+143*length,y*(1-dist),5,c)
          rect(-192,y-14,88,28,6,'#fff','#91a5ce')
          text(['素材齐吗','谁来复核','何时交付'][i],-148,y,13,navy)
        })
        dot(40,0,7,c)
        rect(80,-17,96,34,7,navy)
        text(['封面','正文','附录'][row+1],128,0,15,paper)
      })
    }
    line(237,-191,237,191,c,2.5)
    line(237,0,293,0,c,2.5)
    dot(237,0,10,c)
    rect(293,-30,134,60,9,c);text('总目录',360,0,24,paper)
  })
}
