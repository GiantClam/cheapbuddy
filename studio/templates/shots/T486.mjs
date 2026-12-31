// Sliding blocks split into a red product plinth and a narrow specification column.
function drawStudy(t){
  const red='#f24930',yellow='#ffe149',blue='#1e4cd2',night='#151927'
  const split=ease((t-.26)*5)
  rect(-240,-135,480,270,0,blue)
  if(split<1)each(3,i=>{
    const slide=(i%2?1:-1)*410*((1-ease(.48+t*4-.18*i))-split)
    rect(-240+slide,-135+i*90,480,90,0,[blue,red,yellow][i])
    text(['BLACK','FRIDAY','电子选集'][i],slide,-90+i*90,55,i===2?night:'#fff',900)
  })
  if(split>0){
    const slide=480*(1-split)
    at(slide,0,1,0,()=>{
      rect(-240,-135,309,270,0,red)
      rect(69,-135,171,65,0,yellow)
      text('03',-88,0,172,yellow,950,'center',298)
      at(-86,2,1+.04*sin(12*t),-.31+.21*ease((t-.41)*2),()=>{
        rect(-24,-105,48,210,13,'#222631')
        each(5,j=>dot(0,58+j*9,2.4,'#787c87'))
        rect(-47,-48,94,96,21,grad(-37,0,45,5,'#6f7988','#e3e8f3','#9a9d9f'))
        rect(-42,-43,84,86,18,'#11171d')
        each(3,j=>{
          g.beginPath();g.arc(0,0,31-7*j,-Math.PI/2,-Math.PI/2+ease((t-.37)*2.8-j*.17)*(5.9-j*.8))
          paint(null,[red,yellow,'#60bafa'][j],4.5)
        })
      })
      text('手表  03',154,-101,19,night)
      text('弧形表盘',154,-27,16,'#ffffff')
      text('深色表带',154,-4,13,'#c1d9ff',550)
      text('¥ 260',154,47,32,'#ffffff',800)
      text('样品价格演示',154,88,11,'#ffffff',500)
    })
  }else text('自绘样品演示',170,116,11,night,600)
}
