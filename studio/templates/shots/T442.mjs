// Draw the two arch modules and two round counters of a geometric study.
function drawStudy(t){
  const navy='#0b1946',blue='#477dff',faint='#90c9ff68'
  const phase=min(5,floor(6*t))
  rect(-240,-135,480,270,0,phase>=2&&phase%2?blue:navy)
  if(phase<2){
    const u=3*t
    at(96*(1-ease(u)),0,1,0,()=>{
      for(const y of [-46,-32,0,32,46])line(-315,y,315,y,faint,.7)
      each(4,i=>{
        const x=(i-1.5)*87
        line(x,-90,x,90,faint,.7)
        dot(x,0,34,null,faint,.9)
        function segment(c,w){
          g.beginPath()
          if(i%2)g.arc(x,0,34,-Math.PI/2,1.5*Math.PI)
          else {g.moveTo(x-34,39);g.lineTo(x-34,0);g.arc(x,0,34,Math.PI,TAU);g.lineTo(x+34,39)}
          paint(null,c,w)
        }
        segment('#adc7ff',1.4)
        g.save();g.setLineDash([230,230]);g.lineDashOffset=230*(1-ease(3.5*u-.68*i))
        segment(blue,13);g.restore()
      })
    })
    return
  }
  const c=phase%2?navy:blue,p=t*6-phase
  at(0,0,.80+.2*ease(p*2.2),0,()=>{
    if(phase===2){g.beginPath();g.arc(0,32,79,Math.PI,TAU);paint(c)}
    if(phase===3){g.beginPath();g.moveTo(-55,65);g.lineTo(-55,0);g.arc(0,0,55,Math.PI,TAU);g.lineTo(55,65);paint(null,c,32)}
    if(phase===4)rect(-73,-73,146,146,35,c)
    if(phase===5)dot(0,0,76,c)
  })
}
