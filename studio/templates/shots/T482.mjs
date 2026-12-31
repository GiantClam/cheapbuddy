// One over-ear headphone study is reframed in three aspect ratios.
function drawStudy(t){
  const yellow='#f7d340',white='#fffdf5',black='#0d0e0f'
  rect(-240,-135,480,270,0,black)
  function headset(x,y,r,angle){
    at(x,y,r,angle,()=>{
      g.beginPath();g.arc(0,0,60,Math.PI,TAU);paint(null,'#9b9fa4',12)
      g.beginPath();g.arc(0,0,60,Math.PI+.3,TAU-.3);paint(null,'#4c5056',19)
      for(const d of [-1,1]){
        line(d*60,0,d*60,27,'#d5d6d7',5)
        at(d*54,34,1,d*.18,()=>{
          rect(-15,-29,30,60,12,grad(-15,0,15,0,'#7a7d81','#d7d7d4','#53565b'))
          rect(-10-12*d,-27,20,56,8,'#383a3e','#8f969d',1.3)
          line(d*9,-16,d*9,14,yellow,2.5)
        })
      }
    })
  }
  function arrow(x,y,w){
    line(x,y,x+w,y,yellow,1.7)
    path([[x+w-8,y-7],[x+w,y],[x+w-8,y+7]],yellow,1.7)
  }
  if(t<.59){
    rect(9,-100,205,200,0,null,yellow,1.45)
    text('STEREO',-112,-32,55,white,850,'center',165)
    text('HEADPHONES',-112,20,42,white,750,'center',165)
    arrow(-194,69,126+45*ease(t*2))
    headset(110,2,.67+.47*ease(t*3.4),-.24+.52*t)
  }else{
    const a=ease((t-.59)*4.5)
    each(3,i=>{
      const w=[142,96,75][i],h=[80,96,133][i],x=[-144,16,157][i],y=20*(1-a)
      rect(x-w/2,y-h/2,w,h,0,null,yellow,1.2)
      headset(x,y,.438+.045*sin(i+t*9),i*.16-.16)
      text(['16∶9','1∶1','9∶16'][i],x,83,13,white,600)
    })
    arrow(-61,0,18);arrow(79,0,23)
    text('FORMAT  STUDIES',0,-98,19,white,800)
  }
  text('自绘耳机  /  版式演示',0,117,10,white,500)
}
