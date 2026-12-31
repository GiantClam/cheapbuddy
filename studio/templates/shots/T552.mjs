// Illustrative enclosures only. No unverified dimensions, performance claims, offers or brand assets.
function drawStudy(t){
  const paper='#f5f5ed',navy='#123342',blue='#1b6f94',orange='#c95526'
  g.resetTransform();rect(0,0,canvas.width,canvas.height,0,paper)
  g.translate(canvas.width/2,canvas.height/2)
  const fit=min(canvas.width/270,canvas.height/480);g.scale(fit,fit)
  const stage=min(3,floor(t*4)),u=t*4-stage
  function speaker(b){
    const body=b?'#267c94':'#7a8286',edge=b?'#11495e':'#47515a'
    if(b){
      rect(-32,-74,64,58,17,null,edge,8)
      rect(-19,-79,38,10,3,orange)
      each(6,i=>line(-14+i*5.5,-77,-14+i*5.5,-71,'#ffd1b2',1.1))
    }
    rect(-64,-44,128,96,16,edge)
    rect(-64,-49,128,95,16,grad(-64,-30,64,38,body,b?'#64abbd':'#acb5b6',body))
    rect(-52,-36,104,69,10,edge)
    each(10,j=>each(15,i=>dot(-45+i*6.3+(j%2)*2,-29+j*6.2,1.65,body)))
    if(b){
      rect(-17,-7,34,12,3,'#f9f7ed')
      each(3,i=>dot(-9+9*i,-1,2.3,navy))
    }
    for(const d of [-1,1])rect(d*38-8,51,16,5,2,navy)
  }
  rect(-111,-210,124,23,6,navy)
  text('AI 生成  ·  结构演示',-49,-198,11,paper,600)
  text('音箱草图',88,-198,11,navy,500)
  text(['左右滑动看变化','放大提手结构','两版结构对照','仅供外观比较'][stage],-14,-148,21,navy,800)
  if(stage===0){
    const x=76-152*ease(u)
    at(-10,0,1,0,()=>{
      for(const b of [false,true]){
        g.save()
        if(b)rect(x,-109,110-x,215,0,null)
        else rect(-110,-109,110+x,215,0,null)
        g.clip();speaker(b);g.restore()
      }
      line(x,-105,x,94,orange,2)
      dot(x,76,12,orange)
      for(const d of [-1,1])path([[x+d*3,72],[x+d*7,76],[x+d*3,80]],paper,1.5)
    })
    text('A 版',-78,122,14,navy);text('B 版',56,122,14,blue)
  }
  if(stage===1){
    const pos=-24+46*ease(u)
    at(-19,49,.84,0,()=>speaker(true))
    const cx=-22+pos*.5,cy=-53
    line(cx,cy+29,-19+pos*.84,-13,orange,1.6)
    dot(cx,cy,50,paper)
    g.save();g.clip()
    at(cx-pos*2.1,cy+74*2.1,2.1,0,()=>speaker(true))
    g.restore()
    dot(cx,cy,50,null,orange,2)
    each(13,j=>line(-73+j*10,113,-73+j*10,113+(j%3?5:10),navy,1))
    text('提手宽度待核',-13,143,13,navy,500)
  }
  if(stage===2){
    for(const b of [false,true]){
      const x=b?68:1
      at(x,-72,.39,0,()=>speaker(b))
      text(b?'B 版':'A 版',x,-31,13,b?blue:navy)
    }
    each(3,i=>{
      const y=8+i*43
      g.save();g.globalAlpha=.18+.82*ease((u-.21*i)*5)
      line(-112,y-21,88,y-21,'#b4c4c4',1)
      text(['提手','前标','尺寸'][i],-98,y,14,navy,600,'left')
      if(i===2){
        for(const x of [1,68])text('待核',x,y,13,navy,600)
      }else{
        line(-5,y,7,y,'#788d91',1.8)
        path([[61,y],[66,y+5],[75,y-6]],blue,3)
      }
      g.restore()
    })
    text('只按图中可见结构比较',-11,143,12,navy,550)
  }
  if(stage===3){
    for(const b of [false,true])at(b?37:-61,-64+6*(1-ease(3*u)),.63,0,()=>speaker(b))
    text('A 无提手   /   B 有提手',-12,5,15,navy)
    rect(-102,36,180,42,9,navy)
    text('规格待商家确认',-12,57,15,paper,700)
  }
}
