// The backdrop occupies a constant field of view. Only the aperture and its corners animate.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#f7f3ed')
  const z=ease(t*2.7)-ease((t-.63)*2.7)
  const w=73+167*z,h=58+77*z
  g.save()
  rect(-w,-h,2*w,2*h,26*(1-z),null);g.clip()
  rect(-240,-135,480,270,0,grad(0,-135,0,66,'#81b6c0','#faedca','#f6bb78'))
  dot(-36,-30,26,'#fff2c5')
  each(3,i=>{
    const points=seq(80,j=>[-240+j*6.1,-32+29*i+18*sin(j*.191+i)+11*sin(j*.49+i)])
    path([...points,[243,140],[-240,140]],null,1,['#869e94','#477777','#14434a'][i])
  })
  rect(-240,45,480,90,0,grad(0,45,0,135,'#40939a','#12374a'))
  each(35,i=>line(-64+rand(i)*49,48+i*2.4,-19+rand(i+4)*11,48+i*2.4,'#ffe8ac80',1.3))
  g.restore()
  rect(-214,-121,428,31,16,'#faf8f2')
  text('海岸图集',-194,-106,14,'#173339',700,'left',160,'serif')
  text('目录      关于我们',191,-106,11,'#173339',500,'right')
}
