// One broken ring progresses from extruded slices through a planar selection to a polished mark.
function drawStudy(t){
  const phase=min(2,floor(t*3)),u=t*3-phase,pink='#fa287c',paper='#f5f5f6'
  const flat=phase===1,studio='#16191f'
  rect(-240,-135,480,270,0,flat?paper:grad(-130,-120,100,160,'#212934','#11151b'))
  if(flat){
    each(21,i=>line(i*24-240,-135,i*24-240,135,'#1a46841f'))
    each(13,i=>line(-240,i*24-144,240,i*24-144,'#1a46841f'))
    text('ARC  /  03',-204,-93,11,'#202730',550,'left')
    rect(-204,-75,46,16,2,pink)
    text('R  84',-204,-44,12,studio,600,'left')
  }
  const rot=phase===0?-.49*(1-u):phase===1?-.24*(1-ease(u*1.6)):0
  at(0,0,1,rot,()=>{
    if(!phase)g.scale(1,.76+.24*u)
    function arc(a,b,r,depth,c){
      g.beginPath()
      g.arc(0,depth,r+15,a,b)
      g.arc(0,depth,r-15,b,a,true)
      g.closePath();paint(c)
    }
    const start=.35,end=TAU-.35
    if(!phase){
      for(let i=17;i>=0;i--){
        const a=start+(end-start)*i/18
        const r=74+17*(1-u)*(.5+.5*sin(i*1.35+u*4))
        const d=22*(1-u)+3
        for(let j=d;j>0;j-=.8)arc(a,a+.286,r,j,i===14?'#942449':'#69707f')
        arc(a,a+.286,r,0,i===14?pink:grad(-70,-77,61,83,'#959ea7','#ffffff','#626e7a','#f4f6fc'))
      }
    }else{
      const x=-90+185*u
      const silver=grad(x-110,70,x+110,-39,'#a7afbc','#f7f8f9','#8994a0','#ffffff','#b8bec8')
      arc(start,end,74,0,flat?'#222936':silver)
      arc(4.47,5.16,74,0,pink)
      if(flat){
        rect(-93,-93,186,186,0,null,'#4a64ce')
        for(const x of [-93,93])for(const y of [-93,93])rect(x-3,y-3,6,6,0,paper,'#4a64ce')
      }
    }
  })
  if(flat)cursor(148-68*ease(u*1.6),49+41*ease(u*1.6))
}
