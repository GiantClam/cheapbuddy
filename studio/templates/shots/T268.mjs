// Fixed columns, quarter-turn cutouts, transient baseline title and loop return.
function drawStudy(t){
  const paper='#f7f3e6',black='#1e1b17',ink=['#a64f27','#235851','#29456b']
  rect(-240,-135,480,270,0,paper)
  const vanish=ease((t-.36)*8)-ease((t-.76)*8)
  each(3,i=>at((i-1)*107,-17,1-.98*vanish,
      ((i+(t>.86?0:floor(t*9)))%4)*Math.PI/2,()=>{
    path([[-44,-44],[-4,-44],[-4,4],[44,4],[44,44],[-44,44]],null,1,ink[i])
    g.clip()
    each(21,j=>{
      if(i===0)line(-45,j*5-56,45,j*5-25,paper,1.4)
      if(i===1)each(6,q=>dot(-37+q*14,-47+j*7,1.8,paper))
      if(i===2)oval(0,0,3+3*j,3+3*j,null,paper,1.4)
    })
  }))
  const arm=156+26*sin(t*Math.PI),sag=47+36*(1-vanish)
  g.beginPath();g.moveTo(-arm,50);g.quadraticCurveTo(0,sag,arm,50);paint(null,black,1.5)
  if(vanish>0){g.globalAlpha=ease((vanish-.52)*2.5);text('Three Columns',0,0,39,black,500,'center',350,'serif')}
}
