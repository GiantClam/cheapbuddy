// Section drawing. The button cap, shoulder and rod translate as a rigid body.
// The spring is seated on the base and follows the bottom of the shoulder.
function drawStudy(t){
  const travel=45*(ease((t-.055)*3.2)-ease((t-.575)*3.4)), top=-80+travel
  rect(-240,-135,480,270,0,'#f97027')
  grid(24,'#95290e2b')
  const steel=grad(-16,0,16,0,'#3e4147','#dadee2','#fcf9ec','#868581','#181f29')
  for(const d of [-1,1]){
    const x=d<0?-67:17
    rect(x,68,50,31,2,'#222328')
    rect(x,68,50,5,1,'#f2e5c4')
    const rail=d<0?-67:58
    rect(rail,-10,9,80,1,'#262832')
    each(7,i=>line(x+3+i*6,95,x+11+i*6,80,'#f0995855',1))
  }
  const start=top+26, end=68
  for(const front of [false,true]){
    each(8,i=>{
      const points=seq(32,j=>{
        const lathe=(front?.5:0)+i+j/62
        return [37*cos(lathe*TAU),start+(end-start)*lathe/8-6*sin(lathe*TAU)]
      })
      path(points,'#382315',6)
      path(points,front?'#ffea68':'#a05a12',4)
    })
    if(!front){
      rect(-13,top+3,26,133,4,steel,'#20202a',1)
      rect(-49,top+16,98,10,2,'#222328')
      rect(-54,top-15,108,32,10,grad(-54,0,53,0,'#783400','#ffd45c','#ffab20','#b7620b'),'#302322',1.5)
      rect(-48,top-12,96,5,3,'#ffedaa')
    }
  }
  const note=(x,y,u,v,s)=>{
    const d=x<0?-1:1
    path([[x,y],[x+d*27,y],[u-d*35,v]],'#fcf8f1',1.25)
    dot(x,y,2.5,'#fcf8f1')
    text(s,u,v,14,'#211e1d',700)
  }
  note(-52,top+2,-152,-71,'按钮')
  note(8,top+36,148,-45,'推杆')
  note(-36,(start+end)/2,-152,21,'弹簧')
  note(48,86,148,78,'底座')
}
