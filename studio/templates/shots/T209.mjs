// One request becomes an array of clients that wraps into a network index.
function drawStudy(t){
  const k='#262627',orange='#e55428',paper='#fbf9f1'
  rect(-240,-135,480,270,0,paper)
  const grid=ease((t-.29)*3.3),globe=ease((t-.65)*3.5)
  if(globe>0) {
    dot(0,0,88*globe,paper,k,1.5)
    each(5,i=>oval(0,0,(.1+i*.19)*88*globe,88*globe,null,k,1))
    for(let i=-3;i<=3;i++){
      const y=22*i
      line(-sqrt(88*88-y*y)*globe,y,sqrt(88*88-y*y)*globe,y,k,1)
    }
  }
  each(48,i=>{
    const base=i%8,a=(base+.5)*TAU/8
    const dx=122*cos(a),dy=82*sin(a)
    const x=dx*(1-grid)+(i%8-3.5)*34*grid,y=dy*(1-grid)+(floor(i/8)-2.5)*30*grid
    const u=TAU*i/48+t*2
    if(i<8&&grid<1){line(0,0,x,y,'#78796c',1.4)
      if(i===4){let travel=ease(t*3.4);dot(x*(1-travel),y*(1-travel),7,orange)}}
    if(i<8||grid>i/50)dot(x*(1-globe)+88*cos(u)*globe,y*(1-globe)+88*sin(u)*globe,(i<8?9-4*grid:5)-2*globe,i%4? k:orange)
  })
  if(grid<1)dot(0,0,19*(1-grid),orange)
  text(t<.4?'01    单次请求':t<.7?'02    并发访问':'03    网络索引',-210,110,12,k,500,'left')
}
