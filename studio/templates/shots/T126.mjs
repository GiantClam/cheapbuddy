// Independent paper planes roll under a clipped and taped lighthouse.
function drawStudy(t){
  const paper='#f5ead0',red='#b54533',blue='#3e737c'
  rect(-240,-135,480,270,0,paper)
  each(800,i=>line(rand(i)*480-240,rand(i+8)*270-135,rand(i)*480-237,rand(i+8)*270-134,'#5f2d1522'))
  dot(-102,-53,47,red)
  each(3,k=>{
    const height=12+k*32
    const edge=seq(99,i=>[i*7-340+t*(k+1)*19,height+rand(i*4+k)*8+11*sin(i*.23+k)])
    path([...edge,[280,148],[-280,148]],paper,4,[blue,'#6b9293','#29424b'][k])
  })
  const slide=ease((t-.25)*2.8)
  at(72+146*(1-slide),-12+201*(1-slide),1,-.09+.34*(1-slide),()=>{
    path([[-31,88],[-14,-55],[14,-55],[31,88]],'#ead9b9',5,paper)
    for(let j=0;j<3;j++){
      const y=-44+j*39,w=15+j*5
      path([[-w,y],[w,y],[w+3,y+16],[-w-3,y+16]],null,1,red)
    }
    rect(-17,-75,34,21,2,'#f7cd59','#463a32',3)
    path([[-26,-75],[0,-92],[26,-75]],null,1,'#453e31')
    rect(-24,-58,48,6,0,'#4f4037')
    rect(-8,49,16,39,5,'#433932')
    if(t>.6)at(-22,60,1,.46,()=>rect(-35,-10,90*ease((t-.6)*3),20,0,'#edc46daa'))
  })
}
