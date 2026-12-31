// Sunlight moves behind a fixed ogival window. Each pane is clipped by lead.
function drawStudy(t){
  const dark='#12111c'
  rect(-240,-135,480,270,0,'#211e29')
  const panel=new Path2D('M-86,117 V-17 Q-86,-85 0,-119 Q86,-85 86,-17 V117Z')
  g.save();g.clip(panel)
  rect(-90,-120,180,240,0,'#171522')
  const z=-131+269*t
  const colours=['#114c99','#af2845','#19848d','#f3af52','#5555a8']
  for(let i=-3;i<=3;i++)for(let j=-4;j<=4;j++){
    const x=i*32,y=j*39+(i%2)*19.5
    path([[x,y-19],[x+31,y],[x,y+19],[x-31,y]],dark,3,colours[(i+2*j+15)%5])
  }
  dot(0,-24,58,dark)
  each(12,i=>at(0,-24,1,i*TAU/12,()=>{
    path([[0,0],[12,-37],[0,-57],[-12,-37]],dark,2,colours[(i*3)%5])
    dot(0,-37,4,'#ffdd7c',dark,1)
  }))
  dot(0,-24,17,'#fcd059',dark,3)
  const beam=g.createRadialGradient(z,-18,8,z,-18,155)
  beam.addColorStop(0,'#fff8ca60');beam.addColorStop(.52,'#f8e1a916');beam.addColorStop(1,'#191528bc')
  rect(-91,-121,182,243,0,beam);g.restore()
  g.lineWidth=7;g.strokeStyle='#615951';g.stroke(panel)
  for(const d of [-1,1])each(3,i=>line(d*(109+i*15),-135,d*(109+i*15),135,'#413944',3))
}
