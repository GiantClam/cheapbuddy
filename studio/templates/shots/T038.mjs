// Opening doors, stepped gold lines and sequential bulbs all obey the center axis.
function drawStudy(t){
  const gold='#edbd67',dark='#151216'
  rect(-240,-135,480,270,0,dark)
  for(let d of [-1,1])each(20,i=>{
    const a=i*.074
    line(0,35,d*205*sin(a),35-205*cos(a),'#c08339a0',2)
  })
  const shine=ease((t-.22)*2.4)
  const aura=g.createRadialGradient(0,21,5,0,21,118)
  aura.addColorStop(0,'#ffd689bf');aura.addColorStop(1,'#edb14b00')
  g.globalAlpha=shine;rect(-128,-110,256,245,0,aura);g.globalAlpha=1
  dot(0,20,43,dark,gold,3)
  dot(0,20,36,shine>.4?'#ffeab0':'#a9783c')
  for(let d of [-1,1]){
    const x=d*(10+131*ease(t*2.15))
    path([[x,-135],[d*240,-135],[d*240,135],[x,135]],gold,2,dark)
    each(5,i=>{
      const w=x+d*15*i
      path([[w,130],[w,-70+i*13],[w+12*d,-83+i*13],[w+12*d,-135]],gold,1.3)
    })
    each(11,i=>dot(x+d*7,107-i*18,3,t>.025+i*.081?'#ffe7a1':'#573b25',gold,1))
    each(7,i=>line(0,120-i*8,d*(128-14*i),120-i*8,gold,2))
  }
}
