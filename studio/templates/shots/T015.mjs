// Dry-erase marker follows the actual written path. A magnet glides onto the destination.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#e3e3e1')
  rect(-213,-110,426,220,10,grad(-220,-110,210,110,'#fff','#f1f5f3','#fff'),'#989d9c',5)
  const blue='#185fa5',red='#d72a38'
  let point
  const strokes=[
    'M-143,0 a23,23 0 1 0 -46,0 a23,23 0 1 0 46,0',
    'M-143,0 H-52 C-12,0 -26,-59 17,-59 H121 l-10,-7 m10,7 l-10,7',
    'M-52,0 C-12,0 -26,63 17,63 H121 l-10,-7 m10,7 l-10,7',
    'M144,63 l10,10 l21,-27'
  ]
  strokes.forEach((d,i)=>{
    const f=ease((t*4.65-i)/1.04)
    if(!f)return
    const svg=document.createElementNS('http://www.w3.org/2000/svg','path')
    svg.setAttribute('d',d)
    const dist=svg.getTotalLength()
    point=svg.getPointAtLength(f*dist)
    g.setLineDash([dist*f,dist+3]);g.lineWidth=3.5;g.strokeStyle=i===3?red:blue
    g.stroke(new Path2D(d));g.setLineDash([])
  })
  const shift=ease((t-.43)*3)
  dot(153,-60,22,'#fbfdfe',blue,2)
  dot(159,62,24,'#fffdf9',red,2)
  dot(153-54*shift,-61+124*shift,10,red,'#a73737')
  if(point&&t<.88)at(point.x,point.y,.86,-.68,()=>{
    rect(4,-4,11,8,2,blue);rect(12,-6,58,12,2,'#f6fafb','#40566c',1);rect(55,-6,15,12,1,blue)
  })
}
