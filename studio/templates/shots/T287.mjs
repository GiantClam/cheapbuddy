// All tiles share the same nonuniform parent transform. Handle positions follow its extents.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#131417')
  const wide=ease((t-.25)*4)-ease((t-.62)*4)
  const settle=ease(t*4),exit=1-.8*ease((t-.86)*8)
  const w=exit*(1+1.34*wide),h=exit*(1-.37*wide)
  g.save();g.scale(w,h)
  const blocks=[0,1,2,3,4,9,14,18,23,27,32]
  blocks.forEach((num,i)=>{
    const x=(num%5-2)*26, y=(floor(num/5)-3)*26
    at(x+(rand(i)*245-115)*(1-settle),y+(rand(i+18)*127-68)*(1-settle),1,0,()=>{
      g.save()
      // Small local mountain studies stand in for source photographs.
      rect(-12,-12,24,24,0,grad(0,-12,0,12,['#f79b81','#aac3d3','#c9b489'][i%3],'#f7ecc8'))
      g.clip()
      dot(-7+rand(i)*13,-6,3,'#fff9d5')
      each(2,j=>path([[-13,9-j*4],[rand(i+j*19)*24-12,-4+j*3],[13,6],[13,13],[-13,13]],null,1,j?'#673934':'#536664'))
      g.restore()
    })
  })
  g.restore()
  const x=69*w,y=95*h
  rect(-x,-y,x*2,y*2,0,null,'#65adff',1)
  for(const col of [-1,0,1])for(const row of [-1,0,1])if(row||col)rect(x*col-3,y*row-3,6,6,1,'#f7fafb','#409bf5')
  cursor(x,y)
}
