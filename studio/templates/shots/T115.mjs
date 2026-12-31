// Logical stage 160 x 90. Every primitive falls on an integer cell, enlarged exactly 3x.
function drawStudy(t) {
  g.resetTransform();g.scale(3,3)
  const px=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(round(x),round(y),round(w),round(h))}
  function stroke(x,y,x1,y1,c){
    const count=max(1,abs(x-x1),abs(y-y1))
    for(let i=0;i<=count;i++)px(x+(x1-x)*i/count,y+(y1-y)*i/count,1,1,c)
  }
  const c='#fff7db',night='#0e1a30',aqua='#67d6c2',sun='#ffcd53'
  px(0,0,160,90,night)
  each(62,i=>px(rand(i)*160,rand(4+i)*52,1,1,(i+floor(t*10))%5?'#3d6788':c))
  each(2,j=>each(20,i=>{
    const x=i*12-52*t*(j+.6),y=63-rand(i+12*j)*(29-j*13)
    px(x,y,13,74-y,j?'#294c63':'#1d3750')
    each(3,k=>px(x+2+k*3,y+3,1,2,k===i%3?'#f19d5f':'#0e2137'))
  }))
  px(0,72,160,18,'#102431')
  px(0,72,160,2,aqua)
  each(32,i=>px(i*5,75,2,1,'#224958'))
  const x=round(14+132*min(1,t*1.1))
  const lift=round(24*max(0,1-((x-83)/28)**2)),y=71-lift
  px(76,64,14,8,'#ac4c32');px(76,64,14,2,'#ffae6d')
  each(3,i=>px(78+i*4,67,1,3,'#672c2a'))
  const stars=[[42,53],[83,29],[121,53]]
  function star(x,y,c){px(x-1,y-2,3,5,c);px(x-2,y-1,5,3,c);px(x-4,y,9,1,c);px(x,y-4,1,9,c);px(x-1,y-1,1,1,'#fffadf')}
  for (const [i,[u,v]] of stars.entries()){
    const picked=x>=u-3
    star(12+i*11,10,picked?sun:'#294662')
    if(!picked)star(u,v+round(sin(t*43+i)),sun)
    else if(x<u+10)each(7,k=>px(u+cos(k*.898)*(x-u+4),v+sin(k*.898)*(x-u+4),1,1,sun))
  }
  const stride=x>=146?3:lift>0?6:round(6*sin(x*.45))
  px(x-8,74,16,1,'#0d182d')
  for(const d of [-1,1]){
    stroke(x,y-10,x+stride*d,y,c)
    stroke(x,y-16,x-stride*d,y-12,c)
    stroke(x-stride*d,y-12,x-stride*d+2,y-15,c)
  }
  stroke(x,y-18,x,y-9,c)
  each(13,i=>{const w=floor(sqrt(38-(i-6)**2));px(x-w,y-30+i,2*w+1,1,c)})
  px(x+1,y-25,1,2,night);px(x+4,y-25,1,2,night)
  px(x+2,y-21,2,1,night)
  px(x-5,y-31,9,4,'#ec6e4b');px(x-6,y-28,15,2,'#ff976a')
  px(x-1,y-18,4,2,aqua);px(x-7,y-17,6,2,aqua)
}
