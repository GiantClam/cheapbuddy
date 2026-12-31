// Only the redacted summary follows the outgoing route. Local and cloud indicators are independent.
function drawStudy(t){
  const fg='#223543',green='#276650',blue='#275d9c',paper='#fafaf6'
  const scan=ease(t*3.2),switchToPaths=ease((t-.29)*4)
  rect(-240,-135,480,270,0,paper)
  text('文档检查',-207,-104,21,fg,650,'left',160,'serif')
  text(scan===1?'已识别一个私密字段':'扫描中',205,-103,12,scan===1?green:fg,500,'right')
  line(-207,-81,207,-81,'#cadad2')
  const x=-123*switchToPaths
  at(x,13,1-.16*switchToPaths,0,()=>{
    rect(-87,-81,174,165,7,'#fff','#becfc8')
    text('展览登记表',0,-56,16,fg)
    line(-71,-35,71,-35,'#e3e3e0')
    text('展览  ·  潮汐之夜',-69,-12,12,fg,550,'left')
    text('报名  ·  36 人',-69,15,12,fg,550,'left')
    rect(-72,31,144,25,4,scan>.73?'#ffe0cf':'#efefed')
    text(scan>.73?'联系方式已遮盖':'联系方式  ·  示例',0,44,12,scan>.73?'#8e3f17':fg)
    if(scan<1)line(-90,-74+146*scan,90,-74+146*scan,green,2)
  })
  if(switchToPaths>0)each(2,i=>{
    const c=i?blue:green,y=i?63:-37,q=ease((t-(i?.671:.4))*3.7)
    g.save();g.globalAlpha=switchToPaths
    path([[-49,13],[-24,13],[-24,y],[8,y]],c,1.5)
    rect(8,y-37,194,74,8,'#fff',c)
    text(i?'云端  ·  公开摘要':'本地  ·  保留原表',24,y-13,14,c,680,'left')
    text(round(q*100)+'%',187,y-12,12,c,600,'right')
    line(25,y+14,185,y+14,'#dee4e0',5)
    if(q>0)line(25,y+14,25+160*q,y+14,c,5)
    g.restore()
  })
}
