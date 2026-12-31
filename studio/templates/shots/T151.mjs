// Distinct underpainting, bristled strokes and loaded highlights laid down in order.
function drawStudy(t){
  rect(-240,-135,480,270,0,'#a4794c')
  each(210,i=>line(i*2.3-240,-135,i*2.3-240,135,'#37181029',1))
  const types=[['#715c5a','#29516a','#446877'],['#ebbe80','#244b64','#699b98'],['#e2c490','#3d767a','#eff0c1']]
  for(let pass=0;pass<3;pass++){
    const count=[370,770,1250][pass],f=ease((t-.24*pass)*2.2+.22)
    each(floor(count*f),i=>{
      const id=i+9316*pass,x=rand(id+14)*550-291,y=rand(id+8)*276-138
      const horizon=-16+11*sin(x*.012),crest=abs(sin(x*.025+y*.08))
      const tone=y<horizon?0:crest>.78?2:1
      const w=[56,25,9][pass]*(.64+rand(id))
      const angle=cos(x*.029+y*.037)*.14
      const c=types[pass][tone]
      g.globalAlpha=.7+rand(id+11)*.3
      line(x,y,x+w,y+w*angle,c,[24,7,2.1][pass])
      if(pass===1){
        for(let j=-3;j<=3;j++)line(x+rand(i+j)*4,y+j,x+w+rand(i+j+41)*3,y+j+w*angle,j%2?'#ffffff15':'#2d151326',.7)
      }
    })
  }
  g.globalAlpha=1
}
