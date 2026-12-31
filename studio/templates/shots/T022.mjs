// Dyed cutout bird on a woven screen, with a rod-driven wing and visible pivots.
function drawStudy(t){
  const lamp=g.createRadialGradient(-30+45*t,-10,5,0,0,269)
  lamp.addColorStop(0,'#ffefbc');lamp.addColorStop(.65,'#f9b963');lamp.addColorStop(1,'#854624')
  rect(-240,-135,480,270,0,lamp)
  each(160,i=>line(i*3-240,-135,i*3-240,135,'#99512c10'))
  each(90,i=>line(-240,i*3-135,240,i*3-135,'#ffe7ba29'))
  g.globalCompositeOperation='multiply'
  const brown='#462318',red='#c34821',teal='#3d8d82',gold='#efa925'
  rect(-240,93,480,42,0,'#7f3527')
  each(40,i=>dot(-234+i*12,103,3,'#f7c479'))
  const tilt=sin(t*TAU*3)
  at(-142+270*ease(t),10+5*abs(tilt),1,0,()=>{
    line(-16,0,-39,149,'#63453785',2)
    for(const j of [-1,1]){
      const s=17*j*tilt
      path([[j*13,20],[j*15-4,54],[s+j*12,82-5*abs(tilt)],[s+j*12+14,82-5*abs(tilt)]],brown,4)
      dot(j*15-4,54,4,gold,brown,1.5)
    }
    each(6,j=>at(-38,-4,.89,-.47+j*.16,()=>{
      oval(-45,0,59,10,j%2?teal:red,brown,1.5);oval(-80,0,11,5,gold,brown,1)
    }))
    oval(-4,-2,53,34,red,brown,2)
    at(27,-17,1,.78*ease((t-.77)*5),()=>{
      path([[-9,7],[-8,-50],[16,-54],[25,4]],brown,2,gold)
      each(3,j=>dot(j*9-6,-70-4*sin(j),7,red,brown,1))
      dot(7,-53,21,red,brown,2)
      path([[24,-56],[50,-49],[24,-44]],brown,2,gold)
      dot(13,-57,6,gold,brown,1);dot(14,-58,2,brown)
    })
    at(16,0,1,.4+.65*sin(t*TAU*3),()=>{
      line(-61,2,-96,173,'#45372887',2)
      const wing=new Path2D('M0,-7 Q-48,-34 -80,3 Q-28,38 0,9Z')
      each(6,i=>wing.ellipse(-22-i*8,0,2.3,7,.3,0,TAU))
      g.fillStyle=teal;g.fill(wing,'evenodd');g.strokeStyle=brown;g.lineWidth=1.6;g.stroke(wing)
      dot(0,0,6,gold,brown,2);dot(0,0,2,brown)
    })
  })
  g.globalCompositeOperation='source-over'
  rect(-240,-135,480,270,0,'#7d361b'+(round(22+14*sin(83*t))).toString(16).padStart(2,'0'))
}
