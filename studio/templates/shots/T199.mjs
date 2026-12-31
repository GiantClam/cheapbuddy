// The black registration point survives the moving collage and becomes a document fastener.
function drawStudy(t){
  const paper='#efe6d8',sage='#94a798',plum='#91899f',charcoal='#333132'
  const contract=ease((t-.47)*3.2),turn=ease(t*2.25),move=ease((t-.61)*3.5)
  rect(-240,-135,480,270,0,paper)
  each(1900,i=>{const x=rand(i)*480-240,y=rand(i+731)*270-135
    line(x,y,x+rand(i+12)*2,y-.4,'#67483624',.7)})
  each(8,i=>{
    const a=i*TAU/8+1.62*turn,rx=101+136*contract,ry=88+38*contract
    at(rx*cos(a),ry*sin(a),1-.54*contract,a-turn*.78,()=>{
      if(i%2)rect(-42,-31,84,62,1,i%3?sage:plum,charcoal,1.4)
      else dot(0,0,39,i%3?plum:sage,charcoal,1.2)
      each(7,j=>line(-17,j*5-15,16,j*5-20,'#3b323451',1.2))
    })
  })
  const size=57-28*turn
  rect(-size,-size,2*size,2*size,size*(1-turn),paper,charcoal,2)
  const centreY=153*(1-contract)
  if(contract>0)at(0,centreY,contract,0,()=>{
    rect(-85,-78,174,167,6,'#3329342a')
    rect(-88,-81,174,167,5,'#fffefb',charcoal)
    text('河岸工作室',0,-58,11,'#776478',650)
    text('合同初审',0,-30,22,charcoal,700,'center',134,'serif')
    text('核对授权期限',0,22,14,charcoal,600)
    line(-58,44,58,44,'#dbd6d2',3)
    line(-58,44,-58+116*move,44,'#6c8678',3)
    text('第 03 条',0,63,10,charcoal)
  })
  if(move>0)each(2,i=>{
    const x=(i?1:-1)*(251-96*move)
    line(x,0,i?86:-88,0,charcoal)
    rect(x-43,-17,86,34,4,'#fffefb',charcoal)
    text(i?'附件 02':'项目协议',x,0,12,charcoal)
  })
  dot(0,0,5,charcoal)
}
