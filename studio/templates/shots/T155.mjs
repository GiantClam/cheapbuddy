// Uneven transparent puddles with edge pigment, then pencil contours.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#faf6ec')
  each(2800,i=>dot(rand(i)*480-240,rand(i+23)*270-135,rand(i+6),'#84553510'))
  for(const [x,y,s] of [[-90,6,.76],[72,-22,1]]){
    at(x,y,s,0,()=>{
      g.beginPath();g.moveTo(0,0);g.quadraticCurveTo(-26,72,23,220);paint(null,'#508b537f',7)
      each(25,j=>{
        const angle=j*2.39996,r=68-j*2.57
        const [u,v]=polar(r,angle)
        const f=ease((t-j*.018)*4.8)
        const pts=seq(28,i=>{
          const a=i*TAU/27,size=1+.14*rand(j*8+i)
          return [u+f*31*cos(a)*size,v+f*21*sin(a)*size]
        })
        if(f>0)path(pts,'#ae634236',1,['#dc625f56','#eaaf5a66','#bd325c4d'][j%3])
        if(t>.6)path(pts.slice(0,2+floor(20*ease((t-.6)*2.5))),'#72453e6b',.8)
      })
      if(t>.45)each(35,i=>{const [x,y]=polar(2*sqrt(i),i*2.4);dot(x,y,1.7,'#74432699')})
    })
  }
}
