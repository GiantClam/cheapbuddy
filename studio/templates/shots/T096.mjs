// Countable books. Values are a transparent toy example, with one visible unit per book.
function drawStudy(t){
  const black='#2b2621',paper='#f8efd9',spine=['#cd5d39','#457b85','#e3b15f']
  rect(-240,-135,480,270,0,grad(0,-135,0,135,'#bdb0a1','#f9ebcb'))
  text('每册 = 1 本',-204,-102,17,black,700,'left')
  text('演示数据',199,-102,11,black,550,'right')
  const base=63
  oval(4,base+7,207,14,'#513e2a32')
  rect(-202,base,404,13,3,'#775a47');rect(-205,base-3,410,9,3,'#b79a75')
  const counts=[3,6,9]
  counts.forEach((count,i)=>{
    const x=(i-1)*127
    let visible=0
    each(count,j=>{
      const rise=ease((t-j*.071-i*.094)*7)
      if(!rise)return
      const y=base-18-j*15-25*(1-rise)
      g.save();g.globalAlpha=rise
      rect(x-46,y,94,15,3,spine[i],black,1)
      rect(x-34,y+3,80,9,1,paper)
      rect(x-40,y+3,3,9,1,'#ffd88a')
      g.restore()
      if(rise>.9)visible++
    })
    text(visible+' 本',x,101,20,black)
  })
}
