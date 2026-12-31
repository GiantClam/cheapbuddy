// A moving square and blue disc pass in front of and behind a single sphere.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#050810')
  const a=t*TAU
  const scale=.98*(1-ease((t-.86)*7.1))
  at(0,0,scale,0,()=>{
    const objects=[
      {depth:0,draw:()=>ball(0,-4,72,'#49bfac','#01111e')},
      {depth:sin(a),draw:()=>at(-101*cos(a),37*sin(a),1,-a*.48,()=>{
        rect(-42,-42,84,84,3,grad(-42,-42,42,42,'#a6f7c4','#27a399','#0c2a6c'))
      })},
      {depth:sin(a+2.45),draw:()=>oval(83*cos(a+2.45),56*sin(a+2.45),27+15*abs(cos(a)),42,'#2f65ce','#83a1ed',2)}
    ]
    objects.sort((p,q)=>p.depth-q.depth).forEach(item=>item.draw())
  })
}
