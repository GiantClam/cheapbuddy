// A red field wipes from the left and resolves into a compact cart control.
function drawStudy(t){
  const red='#e83831',dark='#272526',cream='#fff3e2'
  const k=min(3,floor(4*t)),u=4*t-k
  const base=k%2?dark:red,prev=k%2?red:dark
  rect(-240,-135,480,270,0,prev)
  rect(-240,-135,480*(k===0?1:ease(u*4)),270,0,base)
  each(26,i=>{
    const a=rand(i)*TAU+t*1.65,r=147+44*rand(i+33)
    dot(r*cos(a),r*.59*sin(a),1+rand(i+55)*2.3,cream+'ba')
  })
  if(k===0)at(0,0,1+.12*ease(u),-.21*(1-ease(u)),()=>text('F',0,-4,153,cream,950))
  if(k===1)each(6,i=>text('FRIDAY'[i],(i-2.5)*49,64*(1-ease(2.5*u-.21*i)),61,cream,900))
  if(k===2){
    const price=98+round(51*(1-ease(1.35*u)))
    text('¥ '+price,0,4,74,cream,900)
    text('演示价格',0,-66,13,cream,550)
  }
  if(k===3){
    const bounce=sin(u*TAU)*6
    rect(-94,-32,188,64,32,red)
    at(-56,bounce,1,0,()=>{
      path([[-18,-14],[-12,-14],[-7,7],[13,7],[18,-8],[-9,-8]],cream,2.5)
      for(let i of [-5,9])dot(i,14,2.5,cream)
    })
    text('加入清单',24,0,20,cream)
  }
  text('购物界面演示',0,112,11,cream,550)
}
