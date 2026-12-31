// The file, team reply and resulting tasks all belong to one project.
function drawStudy(t) {
  const stage=min(2,floor(3*t)),p=3*t-stage
  const green='#1b6550',grey='#857f76',fine='#d8d7cd',paper='#fffefa',black='#302e2c'
  rect(-240,-135,480,270,0,'#f5f4ee')
  text('山海画册',-187,-95,22,black,650,'left',140,'serif')
  text('项目  06',175,-95,11,green,600,'right')
  rect(-197,-69,394,173,10,paper,fine)
  line(-64,-69,-64,104,fine)
  text('项目文件',-177,-47,11,grey,600,'left')
  landscape(-178,-28,95,63,.6)
  text('海岸封面.pdf',-176,53,12,black,600,'left')
  text('修订稿  02',-176,77,10,grey,500,'left')
  const heading=['项目提问','团队回复','项目总览'][stage]
  text(heading,-44,-46,13,green,700,'left')
  line(-44,-31,176,-31,fine)
  const question='海岸封面交给谁复核？'
  if (stage===0){
    rect(-44,-10,219,66,6,'#f9f8f2',fine)
    const typed=min(question.length,1+floor(p*16))
    text(question.slice(0,typed)+'│',-33,12,13,black,500,'left')
    rect(110,31,56,19,6,green);text('发送',138,40,11,paper)
    cursor(165-29*ease(1.4*p),78-31*ease(1.4*p))
  }else if(stage===1){
    text(question,-44,-10,13,black,500,'left')
    const appear=ease(p*4)
    at(0,14*(1-appear),1,0,()=>{
      g.globalAlpha=appear
      dot(-27,38,16,green);text('林',-27,38,13,paper)
      rect(-2,16,178,47,7,'#e4f4eb')
      text('我来复核，阿宁排版。',9,39,13,black,550,'left')
    })
    if(p>.58)text('已创建 2 个任务',174,81,11,green,600,'right')
  }else{
    text('海岸封面.pdf',-43,-11,13,black,650,'left')
    each(2,j=>{
      const y=25+j*39
      const ready=ease(p*4-j*.64)
      rect(-44,y-15,220*ready,31,5,'#edf2ea')
      text(j?'排版':'复核',-32,y,13,black,650,'left')
      text(j?'阿宁':'林',46,y,12,black)
      text(j?'待开始':'进行中',145,y,11,green)
    })
  }
}
