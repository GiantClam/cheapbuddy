// Fictional jurisdictions. Edges share the same vertices and assemble without overlaps.
function drawStudy(t){
  const navy='#142640',paper='#eff3f7',accent='#d2532e'
  rect(-240,-135,480,270,0,paper)
  const local=ease((t-.33)*7)-ease((t-.58)*6),settle=ease((t-.61)*5)
  const point=(x,y)=>[(x-2)*56+12*sin(7*x+2*y),(y-1.5)*40+11*cos(x*7+y)]
  at(-77*settle,0,1+local*.52-settle*.25,0,()=>{
    each(12,i=>{
      const x=i%4,y=floor(i/4),travel=1-ease((t-.009*i)*4.4)
      at(93*travel*cos(i*TAU/12),62*travel*sin(i*TAU/12),1,travel*.15,()=>{
        path([point(x,y),point(x+1,y),point(x+1,y+1),point(x,y+1)],paper,1.5,i===6?accent:['#44769e','#88a8c7','#285584'][i%3])
      })
    })
  })
  if(local>.3){
    line(46,8,128,-36,navy,1.5);text('07 区',138,-49,15,navy)
  }
  if(settle>.04){
    const p=round(50+17*ease((t-.75)*5))
    text('07 区 · 模拟更新',111,-44,13,navy)
    text(p+'%',111,2,36,accent)
    rect(52,34,118,8,4,'#c5d0db');rect(52,34,118*p/100,8,4,accent)
  }
  text('虚构地图  /  演示数据',-201,112,11,navy,500,'left')
}
