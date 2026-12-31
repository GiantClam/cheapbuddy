// All cards move on a single periodic track. A card can brighten only after it has landed.
function drawStudy(t){
  const step=min(2,floor(t*3)),u=3*t-step,slide=ease((u-.6)/.29)
  const position=step+slide
  rect(-240,-135,480,270,0,'#0e0f10')
  for(let j=-1;j<=4;j++){
    const i=((j%3)+3)%3,x=(j-position)*233
    if(abs(x)>352)continue
    at(x,0,1,0,()=>{
      const landed=abs(x)<.01
      g.globalAlpha=landed?.35+.65*(u<.4?1: u>.89?ease((u-.89)/.11):1-ease((u-.5)/.1)):.35
      const fg=i===2?'#24241f':'#fff'
      rect(-106,-104,212,174,12,['#184ecf','#222326','#f9f6ed'][i],'#ffffff40')
      g.save();g.clip()
      if(i===0){
        text('纯蓝',-86,-62,38,fg,900,'left')
        text('STUDIO',-86,-19,35,fg,900,'left')
        each(5,k=>line(-85+k*32,50,-62+k*32,24,fg,6))
      }else if(i===1){
        text('Portfolio',-88,-76,22,fg,650,'left')
        each(4,k=>at(k%2?42:-42,k<2?-29:22,1,0,()=>{
          rect(-38,-22,76,44,2,['#dd8b4c','#5b9995','#8681cc','#83878f'][k])
          if(k%2)oval(0,0,21,15,null,'#fff',3)
          else path([[-28,17],[21,-16],[25,17]],null,1,'#ffe8c6')
        }))
      }else{
        text('Coastal Notes',0,-63,26,fg,520,'center',176,'serif')
        line(-83,-36,83,-36,fg)
        each(2,k=>each(10,l=>line(-82+k*88,l*8-17,-15+k*88+8*sin(l),l*8-17,'#80796d',1.7)))
      }
      g.restore()
      text(['蓝色工作室','个人作品集','海岸手记'][i],-102,94,14,'#fff',600,'left')
      rect(42,83,63,22,11,'#353739');text('Agent',73,94,11,'#edece8')
    })
  }
}
