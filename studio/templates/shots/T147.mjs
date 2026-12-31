// World coordinates are projected by a pinhole camera. Flat facet colors come from face normals.
function drawStudy(t){
  rect(-240,-135,480,270,0,grad(0,-135,0,135,'#3588a3','#ffe9a8'))
  dot(-79+45*t,-75,26,'#ffdf9a')
  const camera=(t-.5)*1.8
  const project=([x,y,z])=>[(x-camera)*261/z, -12+261*y/z]
  function plane(a,b,c){
    const u=b.map((v,k)=>v-a[k]),v=c.map((w,k)=>w-a[k])
    const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
    const lambert=abs((normal[0]-.72*normal[1]+.26*normal[2])/Math.hypot(...normal))
    const color='hsl('+(194+4*a[2])+', 39%,'+(19+21*lambert+2.8*a[2])+'%)'
    path([a,b,c].map(project),color,.6,color)
  }
  const v=(i,j)=>[i*1.3+.5*rand(i*47+j),j===2?2.3:1.7+.31*sin(i*2+j)-min(4.5,abs(i)*.84)*(.3+rand(j*7+i)*1.24),j]
  for(let j=13;j>2;j--)for(let i=-12;i<12;i++){
    const a=v(i,j),b=v(i+1,j),c=v(i+1,j-1),d=v(i,j-1)
    plane(a,b,c);plane(a,c,d)
  }
}
