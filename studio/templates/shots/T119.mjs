// Orthographic projection. Only the screen translation varies between layers.
function drawStudy(t) {
  const slide=43*(1-ease(t*1.33))
  rect(-240,-135,480,270,0,'#e9f2fa')
  const project=(x,y,z)=>[x-y,19+(x+y)*.5-z]
  at(-.6*slide,0,1,0,()=>{
    for(let i=-360;i<=360;i+=18)for(const sign of [-1,1])
      line(-320,sign*160+i+19,320,-sign*160+i+19,'#abc3d653',.75)
  })
  at(-.8*slide,0,1,0,()=>{
    function box(x,y,z,w,d,h,[top,right,left],roof=true){
      const quad=v=>[project(x,y,v),project(x+w,y,v),project(x+w,y+d,v),project(x,y+d,v)]
      const a=quad(z),b=quad(z+h)
      path([a[1],a[2],b[2],b[1]],null,1,right)
      path([a[3],a[2],b[2],b[3]],null,1,left)
      if(roof)path(b,null,1,top)
    }
    const ivory=['#fff4da','#daa980','#edd8bb'],blue=['#456ebb','#20406f','#345896']
    const side=75+11*ease(t*5)
    box(-side,-side,-9,2*side,2*side,9,['#73cdb6','#39797e','#559a98'])
    box(-9,-side,0,18,2*side,1,blue)
    box(-side,-9,0,2*side,18,1,blue)
    for (let i=-79;i<86;i+=12)if(abs(i)>12){
      line(...project(i,0,1),...project(i+5,0,1),'#fafff3',1.5)
      line(...project(0,i,1),...project(0,i+5,1),'#fafff3',1.5)
    }
    function tower(x,y,maxHeight,start){
      box(x-4,y-4,0,56,56,2,ivory)
      const h=maxHeight*ease((t-start)*3.45)
      if(h<.1)return
      const cover=ease((t-start-.288)*48)
      box(x,y,2,48,48,h,ivory,false)
      for(let f=6;f<h-4;f+=11)for(let w=4;w<44;w+=11)for(let axis=0;axis<=1;axis++){
        const a=(u,z)=>axis?project(x+48,y+u,z):project(x+u,y+48,z)
        path([a(w,f),a(w+6,f),a(w+6,f+5),a(w,f+5)],null,1,axis?'#29486a':'#408199')
      }
      if(cover>0){
        const roof=h+2+14*(1-cover)
        box(x-2,y-2,roof,52,52,4,['#ff8254','#bb4a35','#ec6446'])
        box(x+15,y+18,roof+4,16,12,6,ivory)
      }
    }
    tower(-69,-69,56,.10);tower(-69,18,72,.22)
    tower(18,-69,98,.33);tower(18,18,39,.46)
    const car=-74+147*ease(t)
    box(-7,car,1,6,11,4,['#ffe386','#df892c','#fbad3f'])
    box(-6,car+2,5,4,6,2,ivory)
  })
  at(-slide,0,1,0,()=>{
    for (const [x,y] of [[-70,76],[33,76],[76,36],[76,-44]]) {
      const [u,v]=project(x,y,0)
      line(u,v,u,v-13,'#175764',3)
      oval(u,v-14,6,10,'#1e907c')
      oval(u-1.8,v-16,3.8,8,'#50b787')
    }
  })
}
