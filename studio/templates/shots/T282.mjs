// The same dots form categories, a search capsule and muted document bullets.
function drawStudy(t){
  const colors=['#155aec','#da422b','#eba817','#158058'],dark='#171f2a'
  const converge=ease(t*2.9),list=ease((t-.46)*4.1),y=-10-70*list
  rect(-240,-135,480,270,0,'#fafbf9')
  if(converge>.62){
    const w=30+296*ease((t-.24)*8)
    rect(-w/2,y-22,w,44,22,'#fff','#c7cdd8',1.4)
  }
  each(4,i=>{
    const x=(i-1.5)*88*(1-converge)+(-142+8*i)*converge
    const yy=y+(1-converge)*38*sin(9*t+1.7*i)
    const length=35*(1-converge)
    rect(x-8,yy-8,16+length,16,8,colors[i])
  })
  if(t>.32){
    const phrase='海岸观测记录',letters=min(phrase.length,floor((t-.32)*31))
    text(phrase.slice(0,letters),-87,y,16,dark,550,'left')
    line(-87+16*letters,y-10,-87+16*letters,y+10,dark,1.6)
    dot(131,y-1,7,null,dark,2);line(136,y+4,142,y+10,dark,2)
  }
  if(list>0)each(3,i=>{
    const q=ease((t-.49-i*.075)*5)
    if(q===0)return
    const active=i===1&&t>.7,yy=-21+51*i+10*(1-q)
    g.save();g.globalAlpha=q*(t>.73&&!active?.45:1)
    rect(-157,yy-19,314,39,7,active?'#e8efff':'#fff',active?colors[0]:'#dee1e6')
    dot(-134,yy,5,active?colors[0]:'#9cabb9')
    text(['航线和时刻表','海岸观测记录','月度设备清单'][i],-116,yy,14,active?colors[0]:dark,580,'left')
    text(['航运','海岸','器材'][i],132,yy,12,dark,500,'right')
    g.restore()
  })
}
