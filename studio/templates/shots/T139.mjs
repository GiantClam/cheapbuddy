// Stitches are short bundles of adjacent silk fibers, laid over a woven linen disk.
function drawStudy(t){
  const wood='#bf8044'
  rect(-240,-135,480,270,0,'#714931')
  dot(0,5,119,'#ecdab1',wood,11);dot(0,5,115,null,'#83532b',2)
  rect(-14,-129,28,15,2,'#b39454','#472e15')
  line(-21,-125,21,-125,'#ffe294',3)
  g.save();dot(0,5,112,null);g.clip()
  each(115,i=>{
    line(-115+i*2,-109,-115+i*2,121,'#6e482119',1)
    line(-115,-109+i*2,115,-109+i*2,'#fffbee56',1)
  })
  function stitch(x1,y1,x2,y2,c){
    line(x1+1,y1+1,x2+1,y2+1,'#522f2544',3)
    for(let j=-1;j<=1;j++)line(x1+j*.7,y1,x2+j*.7,y2,c,1.15)
    line(x1,y1,x2,y2,'#ffffff47',.7)
    dot(x2,y2,1.3,'#5e42217e')
  }
  each(14,i=>stitch(3*sin(i*.4),-11+i*8,3*sin((i+1)*.4),-3+i*8,'#287053'))
  each(8,i=>at(0,-17,1,i*TAU/8,()=>{
    each(23,j=>{
      const index=i*23+j
      if(index>186*t)return
      const y=-14-j*2.1,x=15*sin((j+.25)*.134)
      stitch(-x,y,x,y-3,i%2?'#ca4054':'#a83843')
      if(index===floor(t*186)){
        line(x,y-3,x+22,y-28,'#545f67',2)
        line(x,y-4,x+22,y-29,'#f8fafa',.85)
      }
    })
  }))
  dot(0,-17,15,'#d19624')
  each(38,i=>{const [x,y]=polar(2.2*sqrt(i),i*2.4);stitch(x,y-17,x+1,y-19,'#f2c24a')})
  g.restore()
}
