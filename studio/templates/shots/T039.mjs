// Slotted pictograms and a route move on one station grid.
function drawStudy(t){
  const b='#154bc2',w='#fffaf2',yellow='#ffdd50'
  rect(-240,-135,480,270,0,b)
  for(let row=0;row<2;row++)each(18,i=>{
    const x=-280+34*i+34*((t*3)%1)*(row?1:-1)
    if(i%2)dot(x,-116+row*34,15,row?yellow:w)
    else rect(x-14,-130+row*34,28,28,2,row?w:yellow)
  })
  const x=-154+300*ease(t*1.13)
  line(-184,69,184,69,w,5)
  each(4,i=>dot(-154+i*100,69,10,x>=-154+i*100?yellow:b,w,3))
  at(x,2,1,0,()=>{
    rect(-38,-40,76,69,13,w);rect(-30,-27,60,29,5,b)
    dot(-23,15,6,b);dot(23,15,6,b)
    for(let d of [-1,1])line(d*16,30,d*33,49,w,6)
  })
  text('下一站  /  NEXT STOP',-184,103,16,w,700,'left')
  text('0'+(1+floor(min(3,(x+154)/100))),179,103,24,yellow,800,'right')
}
