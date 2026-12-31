// A steady price baseline and curled corner anchor three different product silhouettes.
function drawStudy(t){
  const k=min(2,floor(t*3)),u=t*3-k,night='#252322'
  const hues=['#ccd9f6','#b8e1d1','#ffcab2']
  rect(-240,-135,480,270,0,grad(-110,-128,130,104,'#faf8ed',hues[k]))
  dot(126,211,301+9*sin(u*3),'#fffaf2a6')
  text(['轻盈入耳','桌上水壶','城市滑行'][k],-199,-67,25,night,800,'left')
  text('周末好物  /  演示',-199,-36,13,night,500,'left')
  text(['¥ 120','¥ 160','¥ 480'][k],-199,76,34,night,820,'left')
  text('样例价格',-199,104,11,night,520,'left')
  const lift=1-ease(u*3.6)
  oval(88,93,91-21*lift,7,'#34353f29')
  at(85,6-26*lift,1-.24*lift,-.16*lift,()=>{
    if(k===0){
      rect(-67,22,134,60,27,grad(-51,16,54,75,'#8c989e','#f5f7f8','#84959e'))
      rect(-65,20,130,27,14,'#768596')
      dot(0,62,2,'#46976b')
      for(const d of [-1,1])at(33*d,-28-6*sin(5*u+d),1,d*.25,()=>{
        rect(-9,-15,18,49,7,'#fffefb','#a9b1ba',1.2)
        oval(0,-18,20,16,'#fffefb','#a9b1ba',1.2)
        oval(d*9,-20,5,7,'#444e58')
      })
    }else if(k===1){
      rect(7,-33,66,82,24,null,night,11)
      path([[-52,19],[-92,-41],[-42,-25]],null,1,'#38454b')
      rect(-58,-48,96,121,18,grad(-58,0,38,0,'#828a81','#eeefe9','#a6aba3'))
      rect(-51,-54,82,10,5,night);rect(-17,-65,16,12,4,night)
      rect(-65,71,111,10,4,night)
      rect(-25,-22,9,63,5,'#335748')
      each(4,j=>line(-15,-14+14*j,-7,-14+14*j,night,1.2))
    }else{
      for(const x of [-69,62]){
        dot(x,68,15,night);dot(x,68,7,'#ddd6ca')
        line(x,68,...[x+7*cos(8*u),68+7*sin(8*u)],night,1.4)
      }
      path([[-69,68],[-63,57],[35,57],[62,32],[51,-70]],night,8)
      line(28,-71,72,-71,night,8)
      line(62,32,62,68,night,5)
      line(-54,52,31,52,'#e47037',3.5)
    }
  })
  path([[131,-135],[240,-26],[240,-135]],null,1,'#f49b59')
  path([[131,-135],[161,-108],[146,-106]],null,1,'#b76d3e')
  at(204,-100,1,.785,()=>text('折扣示意',0,0,13,night,750))
}
