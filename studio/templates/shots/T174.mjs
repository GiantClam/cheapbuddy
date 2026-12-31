// The day poster changes only after the edit request has been typed.
function drawStudy(t){
  const paper='#f4efe7',navy='#172634'
  rect(-240,-135,480,270,0,paper)
  const input=ease((t-.16)*5)-ease((t-.7)*4)
  const dusk=t>.57
  at(-92*input,0,1-.18*input,0,()=>{
    rect(-113,-110,226,220,2,'#fff','#c9b89a')
    rect(-104,-100,208,153,0,grad(0,-100,0,53,dusk?'#554173':'#85c6da',dusk?'#f3a553':'#f7e7ba'))
    dot(35,dusk?-6:-55,20,dusk?'#ffa35a':'#fff5cb')
    each(3,j=>path([...seq(17,i=>[-104+i*13,-22+j*25+17*sin(i*.56+j)+4*cos(i*1.5)]),[104,53],[-104,53]],null,1,
      (dusk?['#995672','#572f62','#271940']:['#73a699','#487975','#1c4844'])[j]))
    text(dusk?'日落时分':'清晨山谷',-99,81,18,navy,550,'left',138,'serif')
    text(dusk?'18:45':'06:20',95,81,13,navy,550,'right')
  })
  if(input>0)at(97,0,input,0,()=>{
    rect(-96,-53,192,106,10,'#fff','#b6b0a4')
    text('修改配色',-78,-31,12,navy,600,'left')
    text('把清晨换成日落'.slice(0,max(0,floor((t-.27)*32)))+'│',-78,3,16,navy,600,'left')
    rect(22,17,60,26,13,dusk?'#6a8876':navy);text(dusk?'已更新':'应用',52,30,12,paper)
  })
}
