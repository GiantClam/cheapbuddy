// One line sampled at equal arc lengths. Use the local tangent to build the ink silhouette.
function drawStudy(t) {
  const curve=document.createElementNS('http://www.w3.org/2000/svg','path')
  curve.setAttribute('d',`M-207,42 Q-176,44 -155,25 L-145,6 -139,9 -122,-18 -113,3 -109,1
    L-92,19 Q-80,31 -65,-1 L-49,-23 -41,-19 -16,-63
    L-10,-47 -3,-50 20,-17 Q28,-8 37,-17
    C70,-56 108,-81 82,-97 A21,21 0 1 0 82,-55 Q105,-63 102,-82
    Q92,-38 65,-10 L56,0 Q48,9 62,11
    L77,15 114,-24 119,-15 123,-17 145,8 152,7 168,20
    Q179,33 205,31 C134,37 15,22 -13,41 C-26,51 71,49 92,60 C107,69 -74,83 -139,96`)
  const total=curve.getTotalLength(), end=total*min(1,.017+t*1.064)
  const tip=curve.getPointAtLength(end)
  const track=1-ease((t-.75)/.24), focus=curve.getPointAtLength(max(0,end-16))
  rect(-240,-135,480,270,0,'#f4efe4')
  at(-focus.x*track*1.32,-focus.y*track*.94,1+.86*track,0,()=>{
    each(3200,i=>{
      let x=rand(i)*880-440,y=rand(i+5)*520-260
      line(x,y,x+1+rand(i+9)*3,y+rand(i+10)-.5,'#695a361b',.54)
    })
    const front=[],back=[]
    const samples=drawStudy.samples??=seq(Math.ceil(total/.75)+1,i=>curve.getPointAtLength(i*.75))
    for(let i=0;i*.75<end;i++){
      const s=i*.75,q=samples[i],next=samples[i+1]
      const dx=next.x-q.x,dy=next.y-q.y,l=Math.hypot(dx,dy)||1
      const width=(1.17+.23*sin(s*.048)+.2*rand(s))/l
      front.push([q.x+dy*width,q.y-dx*width])
      back.push([q.x-dy*width,q.y+dx*width])
    }
    g.shadowColor='#1d1a1740';g.shadowBlur=1.6
    path([...front,...back.reverse()],null,1,'#1d1a17')
    g.shadowBlur=0
    dot(tip.x,tip.y,1.5,'#1d1a17')
    g.save();g.filter='blur(6px)';g.globalAlpha=track
    path([[tip.x,tip.y],[tip.x+62,tip.y-80],[tip.x+92,tip.y-63]],null,1,
      grad(tip.x,tip.y,tip.x+66,tip.y-55,'#4d392c55','#4d392c00'))
    g.restore()
  })
}
