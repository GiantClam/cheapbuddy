// A single drawing accumulates the construction, contour and tonal values.
function drawStudy(t) {
  const i=min(2,floor(3*t)), stage=t*3-i
  rect(-240,-135,480,270,0,'#fbf5e8')
  each(850,i=>{const x=rand(i)*480-240,y=rand(i+3)*270-135;line(x,y,x+3,y,'#6b5e4518',1)})
  line(-24,-87,-24,87,'#bca98c',1)
  text('0'+(i+1),-122,-48,44,'#be4d30',700)
  text(['圆形定位','勾出轮廓','添加阴影'][i],-122,3,21,ink,700)
  text(['头和身体相交','眼睛对称排列','翅膀下方加深'][i],-122,35,13,'#724e35',500)
  each(3,j=>rect(-166+j*31,71,26,3,1,j<=i?'#b1492a':'#d7c7b5'))
  at(100,-2,.98,0,()=>{
    const draft='#846b5266', dark='#402e2c', linework=ease((t-.30)*3.26), shade=ease((t-.642)*3.4)
    g.save()
    g.globalAlpha=1-.93*linework
    g.setLineDash([4,4]);line(0,-112,0,106,draft,1.2);line(-93,-34,93,-34,draft,1.2);g.setLineDash([])
    g.beginPath();g.ellipse(0,27,61,73,0,0,TAU*ease(t*5));paint(null,draft,1.6)
    g.beginPath();g.ellipse(0,-37,72,53,0,0,TAU*ease((t-.09)*5));paint(null,draft,1.6)
    g.restore()
    const body=new Path2D('M-54,-9 C-74,58 -41,95 0,95 C41,95 74,58 54,-9 Z')
    const head=new Path2D('M-65,-95 L-38,-79 Q0,-96 38,-79 L65,-95 Q57,-75 68,-46 C86,34 -86,34 -68,-46 Q-57,-75 -65,-95 Z')
    const wing=new Path2D('M49,-10 Q83,16 57,84 Q21,34 49,-10 Z')
    const draw=(shape,fill)=>{
      g.fillStyle=fill;g.fill(shape);g.strokeStyle=dark;g.lineWidth=2.5;g.stroke(shape)
    }
    g.save();rect(-95,-105,190,216*linework,0,null);g.clip()
    draw(body,'#f9ebce')
    if(shade>0){
      g.save();g.clip(body)
      each(floor(70*shade),j=>line(-62,j*1.3-6,12,j*1.3+43,'#c878406d',2))
      g.restore()
    }
    each(2,j=>{g.save();g.scale(j?1:-1,1);draw(wing,shade>.6?'#704431':'#dc8c4d')
      each(floor(20*shade),k=>line(49,k*2+6,58,k*2+15,'#f3cf8c',1.3))
      each(3,k=>line(13+k*5,92,11+k*5,99,dark,3));g.restore()})
    each(3,j=>each(j===1?4:3,k=>{
      const x=(k-(j===1?1.5:1))*15,y=30+j*16
      path([[x-4,y],[x,y+5],[x+4,y]],'#98462e',2)
    }))
    draw(head,'#ce7242')
    each(2,j=>{const x=j?27:-27;dot(x,-37,27,'#ffefd0',dark,2)
      dot(x,-37,14,dark);dot(x+5,-42,4,'#fff7eb')})
    path([[-10,-19],[10,-19],[0,-4]],dark,2,'#f3b237')
    g.restore()
  })
}
