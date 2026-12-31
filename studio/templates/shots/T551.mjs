// Demo graphics and test prices only. No merchant assets or offer are implied.
function drawStudy(t){
  const stage=min(3,floor(t*4)),p=t*4-stage
  const cream='#fff5e1',teal='#173e37',orange='#e14c20',mint='#89d3ac'
  const show=stage===0?ease(.12+1.3*p):1
  rect(-240,-135,480,270,0,cream)
  path([[-240,45],[240,83],[240,135],[-240,135]],null,1,'#f1d1a5')
  const end=stage===3
  const x=end?-116:-122-70*(1-show)
  at(x,end?-21:0,end?.66:.97,.14*(1-show),()=>{
    oval(8,89,62,7,'#57200026')
    rect(-45,-86,90,170,15,grad(-45,0,45,0,'#467765',mint,'#f5ffe4',mint,'#467765'))
    for(const j of [-1,1])rect(-40,j*84-3,80,6,3,grad(-40,0,40,0,'#808480','#f4f2e9','#6c736b'))
    oval(0,-86,35,4,'#a9afa7');oval(0,-87,12,3,'#5e6360','#f5f5ec',2)
    text('青 岸',0,-48,22,teal,850)
    dot(0,7,32,orange,cream,2)
    each(8,i=>line(0,7,28*cos(i*TAU/8),7+28*sin(i*TAU/8),cream,1.4))
    each(6,i=>line(-31,51+i*3,31,51+i*3,'#477364',1))
    const glint=27*sin(t*TAU*2)
    rect(glint,-71,7,135,3,'#ffffff42')
  })
  const reveal=ease(p*4)
  if(stage===0){
    text('包装演示',71,-38,31,teal,850)
    text('青岸 · 柑橘图案',71,1,18,teal)
    rect(-4,27,150,6,3,'#d3d1b6')
    rect(-4,27,150*ease(p*1.25),6,3,orange)
  }else if(stage===1){
    text('样例原价  ¥80',66,-66,18,teal)
    line(9,-65,9+116*ease(p*5),-65,orange,2)
    const y=7-62*(1-reveal)+12*Math.exp(-6*p)*sin(28*p)
    at(70,y,.48+.52*reveal,0,()=>text('¥68',0,0,71,orange,900))
    text('演示价 · 节省 12 元',70,61,15,teal)
  }else if(stage===2){
    text('包装细节',5,-72,22,teal,800,'left')
    each(3,i=>{
      const y=-20+i*43,f=ease((p-.25*i)*5)
      rect(4,y-11,21,21,4,null,teal,1)
      if(f>0)path([[8,y],[13,y+5],[13+10*f,y+5-12*f]],orange,3)
      text(['柑橘图案','金属拉环','底部细纹'][i],40,y,17,teal,650,'left')
    })
  }else{
    text('青岸 · 包装样品',50,-68,18,teal)
    text('¥68',50,-25,44,orange,850)
    rect(-30,8,160,31,16,teal)
    text('样例展示 · 非在售',50,23,13,cream)
  }
  if(!end)text('自绘样品  /  无实际报价',-213,-109,11,teal,550,'left')
}
