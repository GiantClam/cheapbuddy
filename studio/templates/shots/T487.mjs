// Two original products enter along diagonal rails. Each tag pivots about its string.
function drawStudy(t){
  const switching=ease((t-.445)*10),pink='#ee2161',snow='#fffdf9',black='#16151a'
  rect(-240,-135,480,270,0,black)
  for(const [i,c] of ['#333038',pink,'#4a4650'].entries()){
    const x=-275+290*i+60*switching
    path([[x,-135],[x+140,-135],[x+15,135],[x-125,135]],null,1,c)
  }
  function display(caseMode,p,x){
    at(x,0,1,0,()=>{
      const name=caseMode?'CASE':'WATCH'
      each(3,i=>text(name,-72,(i-1)*61,67,i===1?snow:snow+'3c',900))
      at(-57,0,.89,-.14+.09*p,()=>{
        if(!caseMode){
          rect(-26,-120,52,240,14,'#18181c','#e9e0dc',1.8)
          each(19,j=>line(-19,j*12-108,19,j*12-108,'#51505a',4))
          dot(0,0,59,grad(-45,0,48,0,'#979596','#fff','#696972','#ededeb'))
          dot(0,0,51,'#181820')
          each(12,i=>line(...polar(39,i*TAU/12),...polar(46,i*TAU/12),snow,2))
          path([[-19,-17],[0,0],[26,-25]],snow,4)
          line(0,0,...polar(39,p*1.4),pink,2);dot(0,0,5,pink)
        }else{
          path([[-50,-88],[8,-103],[76,-83],[76,81],[17,107],[-50,88]],'#76767c',1.5,'#27262b')
          path([[17,-67],[76,-83],[76,81],[17,107]],'#acaab0',1.4,'#16161b')
          each(3,j=>at(46,-42+j*51,.79,0,()=>{
            g.scale(.76,1)
            dot(0,0,27,'#221524',pink,4)
            each(6,k=>at(0,0,1,k*TAU/6+8*p,()=>oval(6,-12,6,12,'#a84c75')))
            dot(0,0,6,'#131315')
          }))
          each(3,k=>rect(-39,28+k*12,41,4,1,'#6a686e'))
          line(-38,-72,-38,7,pink,4)
        }
      })
      const fall=ease((p-.16)*4)
      at(128,-137-185*(1-fall),1,.32*sin(p*13)*(1-p),()=>{
        line(0,0,0,101,snow,2)
        path([[0,90],[55,118],[55,212],[-55,212],[-55,118]],null,1,snow)
        dot(0,104,5,black)
        text(caseMode?'机箱':'手表',0,132,17,black)
        text(caseMode?'¥ 320':'¥ 168',0,163,26,pink,850)
        text('演示价格',0,190,11,black)
      })
    })
  }
  if(switching<1)display(false,min(1,t*2),-500*switching)
  if(switching>0)display(true,max(0,t*2-1),500*(1-switching))
}
