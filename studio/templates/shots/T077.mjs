// Three physical neon panels, rain and reflection rendered again below the curb.
function drawStudy(t){
  const night='#0e1726'
  rect(-240,-135,480,270,0,night)
  each(15,i=>line(-240,i*15-135,240,i*15-135,'#303643',1))
  const active=floor(t*6)%3
  function signs(){
    each(3,i=>at((i-1)*149,-30,1,0,()=>{
      rect(-64,-69,128,138,8,'#141e26','#354450',3)
      const c=i===active?['#ff5197','#3bbcff','#69ffc8'][i]:'#3b4652'
      const shape=new Path2D('M-21,0 L-48,-22 V22 L-21,0 Q7,-39 48,0 Q9,43 -21,0')
      g.shadowColor=c;g.shadowBlur=i===active?16:0
      g.lineWidth=6;g.strokeStyle=c;g.stroke(shape)
      if(i===active){g.lineWidth=1.7;g.strokeStyle='#fcfffd';g.stroke(shape)}
      dot(25,-3,3,c)
      line(-44,48,40,48,c,3)
    }))
  }
  signs()
  rect(-240,57,480,78,0,'#111b2b')
  g.save();g.translate(2*sin(91*t),89);g.scale(1,-.59);g.globalAlpha=.48;signs();g.restore()
  each(104,i=>{const y=-145+((rand(i)*307+t*860)%307),x=rand(i+21)*489-243
    line(x,y,x-3,y+9,'#b8d1e142',1)})
  each(35,i=>line(-210+rand(i)*420,64+rand(i+8)*66,-190+rand(i)*420,64+rand(i+8)*66,'#50617b70',1))
}
