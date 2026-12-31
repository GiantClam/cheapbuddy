// Portrait layout. The discount is printed on the moving bag, not a separate overlay.
function drawStudy(t){
  const night='#101010',paper='#faf9f4'
  g.resetTransform();rect(0,0,canvas.width,canvas.height,0,night)
  g.translate(canvas.width/2,canvas.height/2)
  const fit=min(canvas.width/270,canvas.height/480);g.scale(fit,fit)
  const leave=ease((t-.71)*7)
  text('促销版式演示',0,-201,11,paper,500)
  if(leave<1){
    const entry=ease(.28+t*3.8)
    g.globalAlpha=1-leave
    text('CYBER',0,-151,31,paper,800)
    text('MONDAY',0,-122,29,paper,800)
    oval(0,99,62+6*sin(t*7),5,'#ffffff1a')
    at(0,18+69*(1-entry)+27*leave,1-.2*leave,-.115*sin(t*8),()=>{
      g.beginPath();g.moveTo(-30,-43);g.bezierCurveTo(-30,-108,30,-108,30,-43);paint(null,'#d9d7cf',4)
      path([[50,-51],[66,-44],[78,61],[60,73]],null,1,'#b7b4b0')
      path([[-53,-51],[50,-51],[60,73],[-64,73]],null,1,paper)
      path([[50,-51],[60,73],[65,-43]],null,1,'#d8d6d1')
      for(const d of [-1,1])dot(d*30,-43,2,night)
      text('网一折扣',0,-16,12,night,650)
      at(0,14,ease(.05+(t-.21)*5),0,()=>text('−20%',0,0,28,night,900))
      text('示意',0,48,10,night,500)
    })
    g.globalAlpha=1
  }
  if(leave>0){
    g.globalAlpha=leave
    text('PAPER',0,-29,33,paper,800)
    line(-43,0,43,0,paper,1)
    text('纸袋习作',0,24,13,paper,550)
  }
}
