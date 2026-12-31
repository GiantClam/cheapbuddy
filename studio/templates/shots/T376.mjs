// Grid origins and the two folded signs share their vanishing points.
function drawStudy(t){
  const black='#040908',mint='#91eeb5',dim='#467e5d'
  const anchor=ease((t-.29)*5)-ease((t-.7)*5.8),fold=ease((t-.69)*6.3)
  const opacity=1-ease((t-.91)*11)
  rect(-240,-135,480,270,0,black)
  g.save();g.globalAlpha=opacity
  g.translate(.55*sin(t*140),.3*sin(t*210))
  g.shadowBlur=4;g.shadowColor='#74c488a6'
  for(const side of [-1,1]){
    const centre=side*106*anchor,extend=1-.77*anchor
    at(centre,0,extend,0,()=>{
      g.save()
      g.globalAlpha=opacity*(1-anchor*.82)
      each(16,i=>{
        const z=((i/16+t*(1.17+fold))%1)**2
        const w=8+367*z,h=.62*w
        rect(-w,-h,w*2,h*2,0,null,dim,1.1)
      })
      for(let j=-5;j<=5;j++)for(const s of [-1,1]){
        line(j*1.6,s*5,j*81,s*250,dim,1)
        line(s*8,j,s*400,j*50,dim,1)
      }
      g.restore()
    })
    const visible=ease((t-.37)*7)*(1-ease((t-.74)*7))
    if(visible>0)at(centre,0,visible,0,()=>{
      g.scale(max(.1,1-fold),1+.36*fold)
      if(side<0){
        for(const j of [-1,0,1])path([[-49,j*23+12],[0,j*23-10],[49,j*23+12]],mint,6)
      }else{
        for(const j of [-1,0,1])oval(j*22,0,22,42,null,mint,4.8)
      }
      if(fold>0)each(9,i=>line(-50,-40+10*i,50,-40+10*i,dim,1.2))
    })
  }
  g.shadowBlur=0
  each(68,i=>line(-240,-135+4*i,240,-135+4*i,'#01030788',1))
  g.restore()
}
