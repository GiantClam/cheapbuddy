// Orthographic ray-sphere intersections. Orbiting key light, diffuse and glossy material lobes.
function drawStudy(t){
  rect(-240,-135,480,270,0,grad(0,-135,0,135,'#1a1e29','#586377'))
  const angle=t*TAU
  const lights=[-.8*cos(angle),-.6,.65+.36*sin(angle)]
  const m=Math.hypot(...lights),[lx,ly,lz]=lights.map(a=>a/m)
  const r=85+12*sin(angle),x=round(22*sin(angle)),y=round(71-r)
  for(let k=0;k<19;k++)oval(x-23*lx,74,r*(1.3-k*.045),20-k*.7,'#14192217')
  const img=g.getImageData(x+130,y+25,220,220),data=img.data
  for(let j=0;j<220;j++)for(let i=0;i<220;i++){
    const u=(i-110)/r,v=(j-110)/r,w2=1-u*u-v*v
    if(w2<0)continue
    const w=sqrt(w2),ndotl=max(0,lx*u+ly*v+lz*w),gloss=max(0,2*w*ndotl-lz)**41
    const rim=(1-w)**3
    const h=.18+.82*ndotl,idx=(j*220+i)*4
    data[idx]=38*h+224*gloss+112*rim
    data[idx+1]=144*h+202*gloss+138*rim
    data[idx+2]=219*h+184*gloss+169*rim
  }
  g.putImageData(img,x+130,y+25)
}
