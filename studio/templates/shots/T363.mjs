// A cubic right-hand arc on the letter O stays registered to its Bézier handles when enlarged.
function drawStudy(t){
  const blue='#174bbb',white='#f5fbff',pale='#afccf0',label='#d1e7ff'
  rect(-240,-135,480,270,0,blue)
  if(t<.19){
    const q=ease(t*6)
    each(3,i=>at(0,0,1,TAU*i/3,()=>{
      line(0,-89,71*q,-89+127*q,white,5)
      dot(0,-89,4,blue,white,1.5)
    }))
    return
  }
  if(t<.72){
    const zoom=1+1.45*ease((t-.28)*3.2)
    at(-54*(zoom-1),0,zoom,0,()=>{
      const outline=new Path2D('M0,-72 C38,-72 57,-43 57,0 C57,43 38,72 0,72 C-38,72 -57,43 -57,0 C-57,-43 -38,-72 0,-72 Z M0,-68 C-27,-68 -39,-36 -39,0 C-39,36 -27,68 0,68 C27,68 39,36 39,0 C39,-36 27,-68 0,-68 Z')
      g.fillStyle=white;g.fill(outline,'evenodd')
      for(const y of [-72,0,72])line(-96,y,102,y,'#c3e8ff99',.6)
      line(0,-98,0,98,'#c3e8ff99',.6)
      const a=[0,-72],b=[38,-72],c=[57,-43],d=[57,0]
      for(const [u,v] of [[a,b],[c,d]])line(...u,...v,pale,1.1)
      for(const pt of [a,b,c,d])dot(...pt,2.6,blue,white,.9)
      line(77,-72,77,0,pale,.7)
      line(74,-72,80,-72,pale,.7);line(74,0,80,0,pale,.7)
      text('72',86,-36,8,label,500)
    })
  }else{
    const q=ease((t-.72)*5)
    each(3,i=>at(-144+28*q,-75+72*i,1,0,()=>{
      text('RkO',0,0,54,white,[900,650,400][i],'center',144,'serif')
      line(-76,30,297,30,pale,.6)
      text(['粗体','中体','常规'][i],98,1,13,white)
      text(['ABC    xyz','0123   456','&    %    ?'][i],224,1,21,white,500,'center',112,'serif')
    }))
  }
}
