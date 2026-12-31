// The red dot detaches from a reserved .example name and opens a camera aperture.
function drawStudy(t){
  const red='#df362f',paper='#ffde86',black='#12111c',zoom=ease((t-.16)*3.3)
  rect(-240,-135,480,270,0,grad(-215,0,215,85,'#ffbe61','#f39dd5'))
  if(zoom<1)at(0,0,1+zoom,0,()=>{
    g.globalAlpha=1-zoom
    rect(-190,-36,380,72,36,'#fff9ea')
    text('coast',-8,0,32,black,650,'right')
    text('example',8,0,32,black,650,'left')
  })
  dot(0,9*(1-zoom),4+127*zoom,red)
  if(zoom>.05)at(0,0,zoom,0,()=>{
    each(8,i=>at(0,0,1,i*TAU/8+1.65*t,()=>{
      path([[3,-44],[99,-42],[46,-111],[0,-109]],red,2,[black,paper,'#932f58','#fff4df'][i%4])
    }))
    dot(0,0,59,black)
    if(t>.42)text('.photo',0,0,26,paper,650)
  })
}
