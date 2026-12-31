// Two original seed mascots. A visible 12-beat call and response, with no borrowed score.
function drawStudy(t){
  const dark='#341518',gold='#ffc840',blue='#5acfce',paper='#ffefbc'
  rect(-240,-135,480,270,0,'#f75e47')
  each(16,i=>{
    const a=i*TAU/16
    path([[0,0],polar(300,a),polar(300,a+.18)],null,1,'#ff754e')
  })
  const beat=t*12,hit=floor(beat),amp=sin(Math.PI*(beat-hit))
  each(2,i=>{
    const clap=hit<10&&((hit%4)<2)===(i===0)?amp:0
    at(i?103:-103,18-14*clap,1,0,()=>{
      const skin=i?blue:gold
      line(0,-63,12,-87,dark,5);oval(17,-79,12,5,skin,dark,4)
      oval(0,-5,65,68,skin,dark,5)
      each(2,j=>{
        const d=j?1:-1
        oval(d*18,-29,5,8,dark)
        const u=d*(55-40*clap)
        line(d*53,31,u,16,dark,13);dot(u,16,15,paper,dark,4)
        oval(d*31,57,18,9,dark)
      })
      oval(0,-10,6,4+clap*4,dark)
    })
  })
  each(10,i=>dot(-112+25*i,108,7,hit>=i?(i%4<2?gold:blue):paper,dark,2))
  if(hit>=10)at(0,-87,.85+.15*amp,-.05,()=>{
    rect(-75,-21,150,42,15,paper,dark,4)
    text('合拍！',0,0,25,dark)
  })
}
