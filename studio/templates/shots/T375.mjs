// Keep the same point on the upper right limb fixed while magnifying vector geometry.
function drawStudy(t){
  const cream='#f9f2dc',teal='#0d4650',yellow='#ffcd55',red='#d84c33'
  rect(-240,-135,480,270,0,cream)
  if(t<.81){
    const zoom=1+15*ease(max(0,t-.1)*1.43)**2
    const fx=31,fy=-28
    at(fx-fx*zoom,fy-fy*zoom,zoom,0,()=>{
      rect(-86,-118,172,236,0,teal)
      text('Near Orbit',0,-92,21,cream,500,'center',142,'serif')
      each(26,i=>dot(rand(i)*154-77,rand(i+7)*136-66,rand(i)*1.1+.38,cream))
      dot(0,0,42,red,yellow,4)
      g.save();g.clip()
      each(6,i=>path(seq(42,k=>[k*2.4-50,10*i-25+7*sin(k*.14+i*.6)]),'#912f24',2.5))
      g.restore()
      at(0,12,1,-.32,()=>{
        g.beginPath();g.ellipse(0,0,68,14,0,-.22,Math.PI+.42);paint(null,yellow,2.8)
      })
      text('一段星球的弧线',0,95,11,cream,530)
    })
    rect(-218,-114,73,27,13,cream,teal)
    text(zoom.toFixed(1)+'×',-181,-100,14,teal)
    if(t<.23)text('星球边缘',154,0,18,teal,520,'center',116,'serif')
  }else{
    const q=ease((t-.81)*8)
    each(5,i=>{
      const a=i*TAU/5
      at((1-q)*170*cos(a),-14+(1-q)*110*sin(a),1,a+.45*(1-q),()=>{
        g.beginPath();g.arc(0,0,35,0,1.03);paint(null,[teal,red,teal,red,teal][i],12)
      })
    })
    if(q>.8)text('Near Orbit',0,54,22,teal,500,'center',162,'serif')
  }
}
