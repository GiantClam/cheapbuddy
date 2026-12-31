// Build an original event name from detached strokes, then turn its orange badge on the same axis.
function drawStudy(t){
  const paper='#eeefec',black='#171819',orange='#ed461d'
  const assemble=ease(t*3.2),cover=ease((t-.47)*10)
  rect(-240,-135,480,270,0,paper)
  if(t<.58){
    each(9,j=>line(-210,-98+24*j,210,-98+24*j,'#c5c6c2',.6))
    each(12,j=>line(-198+36*j,-106,-198+36*j,107,'#cdcecc',.6))
    const A=[[[-21,31],[0,-32],[21,31]],[[-12,8],[12,8]]]
    const glyphs=[A,[[[0,-31],[0,31]],[[-15,-31],[15,-31]],[[-15,31],[15,31]]],[[[-15,0],[15,0]]],
      [[[-20,-31],[-20,31],[4,31],[19,16],[19,-16],[4,-31],[-20,-31]]],A,
      [[[-20,-31],[0,0],[20,-31]],[[0,0],[0,31]]]]
    glyphs.forEach((paths,i)=>{
      const x=(i-2.5)*61
      paths.forEach((pts,k)=>{
        const fly=1-ease((t-.015*i-.009*k)*4.5)
        at(x+77*fly*sin(i*5+k),58*fly*cos(i*4+k),1,fly*(k?.83:-.56),()=>{
          g.lineJoin='bevel';g.lineCap='square'
          path(pts,black,9)
        })
      })
      if(assemble>.6){
        rect(x-27,-38,54,76,0,null,'#e34a2280')
        for(const d of [-1,1])dot(x+d*27,d*38,2.3,orange)
      }
    })
    text('AI 设计日',-180,-65,16,black,700,'left')
    text('山海工作室',180,67,13,black,570,'right')
    rect(-240,-135,480*cover,270,0,'#cecfc9')
  }else{
    const p=ease((t-.58)*2.8),kind=min(2,floor((t-.58)*8))
    rect(-240,-135,480,270,0,black)
    at(0,-11,1,TAU*p,()=>{
      each(6,i=>at(0,0,1,TAU*i/6,()=>{
        const flourish=9+4*sin(i*2+p*TAU)
        rect(-flourish,-78,flourish*2,50,kind===0?0:kind===1?11:4,'#87270e')
        rect(-flourish-3,-82,flourish*2,50,kind===0?0:kind===1?11:4,orange)
      }))
      dot(0,0,14,orange)
    })
    if(p>.72)text('AI 设计日',0,101,16,paper)
  }
}
