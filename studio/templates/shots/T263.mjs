// One small striped fish is the upload, returned preview and animated subject.
function drawStudy(t){
  const dark='#102e40',aqua='#096f80',gold='#ffac46'
  const expand=ease((t-.43)*5)-ease((t-.73)*5)
  rect(-240,-135,480,270,0,'#d2eee9')
  rect(-81,-122,162,244,20,dark)
  rect(-74,-115,148,230,15,'#fafcfb')
  text('图像助手',0,-95,12,dark)
  line(-64,-81,64,-81,'#d8dedb')
  function fish(x,y,s,phase){
    at(x,y,s,.09*sin(phase),()=>{
      path([[-20,0],[-36,-12],[-36,12]],null,1,gold)
      oval(0,0,24,14,gold)
      oval(-7,0,3.5,13,'#fff1cf')
      oval(4,0,3.5,13,'#fff1cf')
      dot(15,-3,2.5,dark)
    })
  }
  const up=ease(t*5)
  at(23,29-83*up,1,0,()=>{
    rect(-40,-21,80,42,7,'#c5f1ee')
    fish(2,0,.78,0)
  })
  text('让小鱼游起来',-157,-36,14,dark)
  if(t>.2){
    const q=ease((t-.2)*5)
    text('返回短片',-36,-18,11,aqua)
    text(t<.78?'预览动画':'继续配音',152,32,14,dark)
    rect(-62,-6,116,69,6,'#e6efeb')
    line(-59,59,-59+111*q,59,aqua,3)
    if(q>.44){
      const w=116+332*expand,h=69+171*expand
      at(-4+4*expand,29*(1-expand),1,0,()=>{
        rect(-w/2,-h/2,w,h,8,grad(0,-h/2,0,h/2,'#12b5c4','#165178'))
        g.clip()
        each(20,i=>dot((rand(i)-.5)*w,((rand(i+1)-t*2+3)%1-.5)*h,1+expand*3,null,'#dafefb8f',1))
        fish((-.24+.51*ease((t-.42)*2.4))*w,8*sin(t*22),.79+1.7*expand,t*23)
      })
    }
  }
  if(t>.82){
    rect(-60,77,120*ease((t-.82)*7),26,11,aqua)
    if(t>.9)text('添加声音',0,90,12,'#fff')
  }
}
