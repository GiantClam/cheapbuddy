// The second choice only appears on the selected branch.
function drawStudy(t){
  const paper='#f8f5ee',navy='#203953',green='#23694c',grey='#a0a6a8'
  rect(-240,-135,480,270,0,paper)
  function tile(x,y,w,s,selected){
    rect(x-w/2,y-17,w,34,8,selected?green:'#fff',selected?green:grey,1)
    text(s,x,y,14,selected?paper:navy,600)
  }
  tile(-153,0,117,'如何出行？',false)
  each(2,i=>{
    const y=(i?1:-1)*44,variety=(!i&&t>.35)
    const f=ease(t*4-i*.2)
    path([[-95,0],[-67,0],[-67,y*f],[-38,y*f]],variety?green:grey,2)
    at(0,y,f,0,()=>tile(0,0,74,i?'骑行':'步行',variety))
  })
  each(2,i=>{
    const active=i===1&&t>.74,f=ease((t-.39)*4-i*.2),y=-83+i*78
    if(f===0)return
    path([[37,-44],[74,-44],[74,-44+(y+44)*f],[102,-44+(y+44)*f]],active?green:grey,2)
    at(146,y,f,0,()=>tile(0,0,90,i?'海边':'森林',active))
  })
  const drift=ease((t-.37)*2.8)
  cursor(4+144*drift,-33+40*drift+92*(1-ease(t*3.1)))
  if(t>.74)text('步行 → 海边',57,85,20,green,700)
}
