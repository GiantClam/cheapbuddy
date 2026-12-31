// A continuous spiral; the dark dial ticks and hands are only line-width variations.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#f4eddb')
  const steps=15000,progress=.087+.913*t
  let last=[0,0]
  for(let i=1;i<steps*progress;i++){
    const a=TAU*40*i/steps,r=108*i/steps
    const x=r*cos(a),y=r*sin(a)
    const rim=r>101||(r>84&&abs(sin(6*a))<.22)
    const hands=(x>=0&&abs(x+y*1.3)<4&&r<78)||(x<=0&&abs(x-y*.5)<4&&r<60)
    const thickness=rim||hands||r<8?2.6:.52+.54*(.5+.5*cos(a))
    line(last[0],last[1],x,y,'#271e19',thickness)
    last=[x,y]
  }
}
