// Morph one closed contour. Open the pupil and split the globe with negative space.
function drawStudy(t){
  const paper='#fffcf5',black='#101010'
  rect(-240,-135,480,270,0,black)
  const lightning=[[-12,-96],[59,-96],[21,-16],[78,-16],[-33,95],[-12,19],[-76,19],[-43,-39]]
  const bubble=[[-68,-66],[69,-66],[84,-51],[84,44],[64,57],[-15,57],[-68,87],[-84,-49]]
  const eye=seq(8,i=>polar(90,(i-3)*TAU/8))
  const a=ease((t-.09)*6),b=ease((t-.4)*5.9),c=ease((t-.71)*5)
  const pts=lightning.map((p,i)=>p.map((v,j)=>{
    const middle=v+(bubble[i][j]-v)*a
    const target=eye[i][j]*(j===1?.59+.41*c:1.2-.2*c)
    return middle+(target-middle)*b
  }))
  if(c<.98)path(pts,paper,8,paper)
  if(b>0&&c<1)oval(0,0,32*b*(1-c),34*b*(1-c),black)
  if(c>0){
    dot(0,0,91*c,paper)
    g.save();g.clip()
    for(const d of [-1,1]){
      line(-79*c,d*35*c,79*c,d*35*c,black,8)
      g.beginPath();g.moveTo(0,-91*c);g.quadraticCurveTo(d*86*c,0,0,91*c);paint(null,black,8)
    }
    line(-91*c,0,91*c,0,black,8)
    g.restore()
  }
}
