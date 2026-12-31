// The pricing panel intentionally carries no invented rate or promotion.
function drawStudy(t){
  const dark='#191827',ink='#f4f0f6',tone=['#ebb580','#98ddc1','#b9a4fe']
  const stage=min(3,floor(t*4)),p=t*4-stage
  rect(-240,-135,480,270,0,dark)
  if(stage===0||stage===3){
    const merge=stage===3,step=merge?1-ease(p):ease(p*1.45)
    text(merge?'合并实例':'一次提交，三种输出',0,-105,19,ink)
    each(3,i=>{
      const y=65*(i-1),c=tone[i],x=merge?-166:167
      const points=[[0,0],[x*.37,y],[x,y]]
      const entry=merge?130*step:-80
      path(merge?[[x,y],[-61,y],[0,0]]:[[entry,0],[-30,y],[x,y]],c,1.6)
      if(!merge){
        const move=ease(p*1.9-.4)
        rect(7,y-16,87,32,7,c)
        text(['模型甲','模型乙','模型丙'][i],50,y,13,dark)
        if(move>0)at(x,y,move,0,()=>{
          rect(-37,-17,74,34,6,dark,c)
          text(['提纲','草图','字幕'][i],0,0,14,c)
        })
        dot(-80+88*step,y*min(1,step*1.7),4,c)
      }else each(5,j=>{
        const k=1-ease(p*1.55-j*.1)
        dot((x+j*14)*k,y*min(1,k*1.65),5,c)
      })
    })
    if(!merge){
      rect(-206,-19,132,38,9,ink)
      text('制作海湾图册',-140,0,15,dark)
    }else{
      rect(-42,-22,84,44,8,ink)
      text('图册工程',0,0,14,dark)
      text('流程演示',0,101,11,ink,500)
    }
  }else{
    text(stage===1?'费用核对':'接入检查',0,-97,22,ink)
    each(3,i=>{
      const q=ease((p-.2*i)*4),y=-49+i*56
      rect(-160,y-20,320,40,7,'#272637','#504d64')
      text((stage===1?['单项费率','可用折扣','实际派单']:['关联素材','选择输出','预览流程'])[i],-141,y,14,ink,600,'left')
      if(stage===1){
        text(['待核实','未确认','已禁用'][i],138,y,13,tone[i],600,'right')
        line(-144,y+15,-144+282*q,y+15,tone[i],1.6)
      }else{
        dot(130,y,10,null,tone[i],1.5)
        if(q>0)path([[124,y],[128,y+4],[128+9*q,y+4-10*q]],tone[i],2)
      }
    })
    text('本机流程演示，未提交订单',0,108,12,ink,500)
  }
}
