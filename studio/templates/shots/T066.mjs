// Local drawn landscape inside an original hare profile. The two planes pan independently.
function drawStudy(t){
  rect(-240,-135,480,270,0,grad(0,-135,0,134,'#d7d3d0','#ede7df'))
  each(110,i=>line(-238+i*4.5,-135,-238+i*4.5,135,'#ffffff1a',1))
  at(-29+46*t,8,1,0,()=>{
    const hare=new Path2D('M-127,82 Q-149,59 -128,43 C-125,-18 -51,-27 11,-23 L37,-49 C3,-70 -10,-137 22,-118 Q48,-97 58,-65 C55,-114 91,-143 90,-118 Q94,-85 78,-66 Q114,-67 132,-32 L117,-12 L85,-4 Q79,35 51,57 Q106,51 114,76 L34,78 L19,69 Q-1,80 -29,78 L-116,81Z')
    g.save();g.clip(hare)
    rect(-150,-148,300,250,0,grad(0,-145,0,80,'#303237','#93969b','#252831'))
    each(3,j=>{
      const ridge=seq(55,i=>[i*9-219-t*46,-38+j*36+11*sin(i*.24+j)+17*cos(i*.69+j)])
      path([...ridge,[193,96],[-219,96]],null,1,['#796f69','#40424a','#1f2229'][j])
    })
    each(15,i=>{
      const x=i*21-148-73*t,y=29+13*sin(i*1.26)
      rect(x,y,19,32,1,'#25252b')
      path([[x-3,y],[x+9,y-9],[x+21,y]],null,1,'#292932')
      rect(x+3,y+5,5,6,0,t>rand(i)*.66?'#ffce84':'#35343a')
    })
    g.restore()
    dot(99,-44,4,'#ffd28e')
    line(128,-34,134,-34,'#27282c',3)
  })
}
