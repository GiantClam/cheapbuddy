// Staggered portrait tiles settle on a unit grid. Neither the sidebar nor its CTA moves.
function drawStudy(t){
  const dark='#1a1a1d',grey='#28282b',red='#e33529',sand='#f3e7ca'
  g.resetTransform();rect(0,0,canvas.width,canvas.height,0,dark)
  g.translate(canvas.width/2,canvas.height/2)
  const fit=min(canvas.width/270,canvas.height/480);g.scale(fit,fit);g.translate(-135,-240)
  const unit=45
  each(5,i=>each(11,j=>rect(i*unit,j*unit,unit-1,unit-1,0,(i+j)%2?grey:dark,'#ffffff14')))
  const col=[14,91,24,95]
  each(4,i=>{
    const arrival=ease(.35+4.5*t-.63*i),slide=ease((t-.46-.04*i)*6)-ease((t-.77-.018*i)*6)
    const side=i%2?-1:1
    const x=col[i]-side*168*(1-arrival)+side*55*slide,y=34+98*i
    rect(x+4,y+5,85,87,0,'#00000050')
    rect(x,y,85,87,0,red)
    text('SALE'[i],x+42,y+44,77,dark,950)
  })
  rect(189,0,81,480,0,sand)
  text('N° 04',229,47,15,dark,800)
  line(202,71,257,71,dark,1)
  text('周末',229,99,15,dark)
  text('选集',229,121,15,dark)
  text('八折',229,221,22,red,850)
  text('促销演示',229,249,12,dark,550)
  rect(199,312,61,35,18,dark)
  text('查看',229,329,14,sand)
  text('版式样例',229,444,11,dark,550)
}
