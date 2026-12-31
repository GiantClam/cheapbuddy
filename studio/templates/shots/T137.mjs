// Coloured pencil. Both passes are clipped to a petal, including the crossing strokes at its base.
function drawStudy(t) {
  rect(-240,-135,480,270,0,'#f8efdc')
  each(4800,i=>{const x=rand(i)*480-240,y=rand(i+7)*270-135
    line(x,y,x+rand(i+57)*3,y-rand(i+5),'#60412220',.65)})
  at(-5,-16,1,.32,()=>{
    const leaf=new Path2D('M 0,78 Q8,55 68,45 Q56,90 0,78')
    g.save()
    g.strokeStyle='#567a56';g.lineWidth=1.8
    g.beginPath();g.moveTo(0,0);g.quadraticCurveTo(-13,66,16,158);g.stroke()
    g.stroke(leaf);g.clip(leaf)
    each(160,i=>line(i*.7-45,92,i*.7+19,32,i%4?'#487c55aa':'#6e813b99',.75))
    g.restore()
    line(-1,78,62,49,'#2d613c',1.3)
    const petal=new Path2D('M -5,-19 C -30,-37 -11,-76 1,-92 Q 34,-46 6,-17 Z')
    each(15,i=>at(0,0,.92+rand(i+80)*.17,TAU*i/15,()=>{
      const fill=ease((t-.19-i*.028)*9), shade=ease((t-.64-i*.015)*10)
      g.strokeStyle='#c7923477';g.lineWidth=.85;g.stroke(petal);g.clip(petal)
      each(floor(132*fill),j=>{
        const y=-17-j*.61,x=rand(j+80*i)*6
        line(-22-x,y+12,21,y-14,['#e8840aac','#eca818bf','#f4bd32de'][j%3],1.35)
      })
      each(floor(69*shade),j=>{
        const x=j*.58-40
        line(x,-55,x+44,-10,j%3?'#bf43148f':'#8c3c1499',.85)
      })
      if(fill>.7)line(0,-21,2,-81,'#b66f2483',1)
    }))
    dot(0,0,26,'#d4ab5a','#784529',1)
    each(floor(336*ease(.1+t*4)),i=>{
      const [x,y]=polar(1.34*sqrt(i),i*2.39996)
      line(x-1.1,y+.9,x+1.1,y-.9,i%4?'#6c361b':'#512318',2.35)
    })
  })
}
