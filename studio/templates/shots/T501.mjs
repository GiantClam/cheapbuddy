// A clothes rail, an adult dress form and two slanted editorial ribbons.
function drawStudy(t){
  const purple='#6424ac',yellow='#fce45a',paper='#eee6d9',ink='#282430'
  const close=ease((t-.22)*3.9)
  rect(-240,-135,480,270,0,grad(-200,-100,155,126,'#e4daca','#b1a293'))
  rect(-240,84,480,51,0,'#9f9186')
  at(-96-110*close,0,1,0,()=>{
    rect(-90,-79,180,167,5,null,ink,4)
    each(6,i=>at(-69+i*27,0,1,.04*sin(13*t+i),()=>{
      path([[0,-78],[0,-66],[-19,-57],[20,-57],[0,-66]],ink,1.7)
      path([[-17,-58],[17,-58],[24,27],[-21,30]],null,1,[paper,purple,yellow,ink][i%4])
    }))
  })
  const x=103-79*close
  oval(x,103,49,5,'#39353444')
  at(x,2,1.03+.08*close,0,()=>{
    line(0,19,0,87,ink,5);line(-26,88,26,88,ink,6)
    rect(-11,-77,22,23,4,paper)
    path([[-13,-61],[-39,-47],[-62,9],[-44,22],[-26,-15],[-29,43],[29,43],[26,-15],[44,22],[62,9],[39,-47],[13,-61]],ink,2,purple)
    path([[-13,-61],[0,-38],[13,-61]],null,1,paper)
    line(0,-38,0,41,ink,1.2)
    for(const d of [-1,1])line(d*12,21,d*21,12,yellow,2.5)
    each(4,j=>dot(0,-22+16*j,2,yellow))
  })
  if(t>.25){
    g.beginPath();g.arc(x,-1,89,-1.2,-1.2+ease((t-.25)*3.2)*5.6);paint(null,yellow,2.2)
    text('SALE',-138,0,73,yellow,900,'center',118)
  }
  at(0,-100,1,-.105,()=>{
    rect(-285,-17,564,34,0,yellow)
    text('FRIDAY   /   STUDIO   /   FRIDAY',-58+115*t,0,21,purple,900,'center',309)
  })
  at(0,98,1,.09,()=>{
    rect(-290,-16,570,32,0,purple)
    text(t>.55?'外套样品    ·    八折演示':'服饰陈列    ·    自绘演示',32*cos(t*5),0,15,yellow,750)
  })
}
