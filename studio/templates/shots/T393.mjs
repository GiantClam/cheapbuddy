// A stationary embossed sheet samples the moving still life. Cell boundaries never follow the object.
function drawStudy(t) {
  const zoom=1+.38*(ease((t-.21)*6)-ease((t-.65)*5))
  rect(-240,-135,480,270,0,grad(-240,-90,210,80,'#f9f9f8','#bdbec2'))
  rect(-240,67,480,68,0,grad(0,67,0,135,'#e2e0dd','#fdfdfb'))
  const x=-176+318*ease(min(1,t*1.13)),s=zoom
  at(x*s,0,s,0,()=>{
    oval(17,83,64,6,'#45444635')
    oval(0,82,44,5,'#45444644')
    rect(-14,-87,28,44,6,'#b85e28')
    rect(-16,-92,32,16,2,grad(-16,0,16,0,'#40322e','#a58971','#50342d'))
    rect(-38,-57,76,138,23,grad(-38,0,38,0,'#80311b','#db541f','#f18946','#9e3811'))
    rect(-34,-22,68,68,4,'#fcf0da');dot(0,0,12,'#094749')
    text('CITRUS',0,27,13,'#094749',800)
    rect(-30,-39,6,41,3,'#ffffff60')
  })
  const img=g.getImageData(0,0,480,270), data=img.data, src=new Uint8ClampedArray(data)
  const left=round(240-103*s),right=480-left
  for(let y=0;y<270;y++)for(let x=left;x<right;x++){
    const u=(x-240)/(12*s),v=(y-135)/(12*s)
    const dx=u-floor(u)-.5,dy=v-floor(v)-.5
    const sx=round(x-18*s*dx),sy=max(0,min(269,round(y-16*s*dy)))
    const shade=dx<-.44||dy<-.44?21:dx>.43||dy>.43?-22:round(14*(dx+dy))
    for(let c=0;c<3;c++)data[(y*480+x)*4+c]=src[(sy*480+sx)*4+c]*.85+33+shade
  }
  g.putImageData(img,0,0)
  for (const x of [left-240,right-240])rect(x-4,-135,8,270,0,
    grad(x-4,0,x+4,0,'#4a4847','#fafbfa','#646366','#373634'))
}
