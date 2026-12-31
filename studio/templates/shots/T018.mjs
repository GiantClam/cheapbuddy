// A runner reaches a fork and the pulse travels down the chosen branch.
function drawStudy(t){
  const black='#22201e',red='#de4b30',paper='#fcf7ed'
  rect(-240,-135,480,270,0,paper)
  const walk= min(1,t*1.13),x=-187+367*walk
  const level=s=>s<0?42:42-s*.38
  line(-200,42,0,42,black,2)
  for(const d of [-1,1]){
    line(0,42,194,42+d*194*.38,black,2)
    dot(194,42+d*194*.38,5,paper,black,2)
  }
  if(x>0)line(0,42,x,level(x),red,4)
  const body=x=>{
    const a=x*.14, step=sin(a)*15
    line(0,-34,6,-65,black,2.6);dot(7,-78,12,red,black,2.5)
    for(const d of [-1,1]){
      const foot=x+step*d
      const base=level(foot)-level(x)-abs(cos(a))*((d*cos(a))>0?10:0)
      path([[0,-34],[8+step*d/2,-19],[step*d,base],[step*d+5,base]],black,2.6)
      path([[5,-57],[3-step*d,-43],[9-step*d*1.25,-47-step*d/2]],black,2.6)
    }
  }
  at(x,level(x),1,0,()=>body(x))
  for(let j=0;j<3;j++){
    const z=65+j*39
    dot(z,level(z),4,z<x?red:paper,z<x?red:black,1.5)
  }
}
