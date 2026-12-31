// Background applications rotate through the fixed dock. The middle mark stays registered.
function drawStudy(t){
  const frame=min(4,floor(t*6.3)),exit=ease((t-.68)*4.6)
  const colors=['#1b3f50','#50204d','#17413d','#28358a','#462920']
  rect(-240,-135,480,270,0,grad(-220,-115,213,91,colors[frame],'#10121c'))
  g.save();g.globalAlpha=1-exit
  each(3,i=>at(-125+i*126+12*sin(11*t+i),-45+13*cos(9*t+i),.95,0,()=>{
    rect(-82,-64,164,133,8,'#0c0c1b38')
    rect(-84,-68,164,132,8,'#f8f7ed')
    each(3,j=>dot(-72+8*j,-58,2.3,['#e35b54','#eebd51','#65ac7b'][j]))
    rect(-75,-48,146,104,4,colors[(i+frame)%5])
    g.clip()
    if((i+frame)%3===0)each(9,k=>line(-60,k*11-39,-60+81*rand(k)+44,k*11-39,'#ffedad',3))
    else if((i+frame)%3===1)each(8,k=>rect(-66+k*17,38,12,-22-48*rand(k),1,'#ff9073'))
    else each(6,k=>dot(5,5,7+k*12,null,'#7ae4c9',3))
  }))
  rect(-184,54,368,65,18,'#ffffff47','#ffffff84')
  each(7,i=>{
    if(i===3)return
    const x=49*(i-3),shape=(i+frame)%4
    rect(x-20,66,40,40,10,['#f2b56e','#e37384','#6d85ef','#45978c'][shape])
    if(shape===0)dot(x,86,9,null,'#fff',3)
    if(shape===1)path([[x-11,87],[x-4,94],[x+12,77]],'#fff',3)
    if(shape===2)each(3,j=>line(x-10,j*6+80,x+9,j*6+80,'#fff',2))
    if(shape===3)rect(x-9,77,18,18,5,null,'#fff',2.4)
  })
  g.restore()
  at(0,86-86*exit,1+1.05*exit,0,()=>{
    rect(-23,-23,46,46,12,'#1e212a','#e1f5cf',1.4)
    path([[-14,10],[-7,-9],[0,10],[8,-9],[14,10]],'#d2f7a2',4)
  })
}
