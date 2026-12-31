// A single illustrated cup recurs across website, pitch cards and three poster layouts.
function drawStudy(t){
  const paper='#fff1d6',dark='#4c2b1b',red='#c55021',light='#f2d09b'
  rect(-240,-135,480,270,0,'#f3e8d7')
  dot(196,-108,8,red)
  function image(x,y,s){
    at(x,y,s,0,()=>{
      oval(4,5,49,41,'#b58758')
      dot(0,0,39,paper)
      oval(35,0,14,9,null,paper,6)
      dot(0,0,31,dark)
      each(6,j=>oval(0,11-j*4,12+j*1.8,4,'#e9b873'))
      line(0,17,0,-18,paper,3)
    })
  }
  const deck=ease((t-.32)*4.7),posters=ease((t-.68)*4.5)
  each(3,i=>{
    const index=[-1,1,0][i]
    if(index&&deck===0)return
    const w=258-113*deck,h=143+33*posters
    at(index*(93*deck+57*posters),-14+abs(index)*13*(1-posters),1,index*.14*(deck-posters),()=>{
      rect(-w/2,-h/2,w,h,4,paper,'#b2885b')
      if(deck<.2){image(51,0,1.26);text('海岸咖啡',-109,-10,19,dark,650,'left',100,'serif');text('今日手冲',-109,22,12,red,500,'left')}
      else {
        text('海岸咖啡',0,-51,17,dark,650,'center',120,'serif')
        image(0,2,.78)
        text(['豆子','冲煮','门店'][i],0,54,13,red)
      }
    })
  })
  rect(-130,88,260,36,18,'#fffdfa','#d3b697')
  text(t<.34?'创建咖啡网站':t<.68?'用这杯咖啡做演示稿':'再排三张发布海报',0,106,14,dark)
}
