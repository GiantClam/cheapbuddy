const colorAlpha=(c,v)=>c.slice(0,7)+v
const goods=['gift','hoodie','watch','can','pack','shoe','bottle','audio','notebook','bag']
// Every composition is drawn from an absolute time. No wall clock, network,
// unseeded noise, autoplay, remote fonts, external stills or audio sources.
const canvas=document.querySelector('canvas'), g=canvas.getContext('2d',{willReadFrequently:true})
const n=Number(plan.code.slice(1)),id=plan.id.split('.')[1],TAU=2*Math.PI
const {sin,cos,floor,abs,min,max,sqrt,round}=Math
const palettes={
  blue:'eff4ff 10234f 265def fd7048', ice:'d1f1f6 153946 0673ae e27252', white:'fafaf6 202021 483edf f86c40',
  mint:'def8e9 053e36 078865 ee6633', red:'f03f30 fff5d1 1f1920 ffd431', dark:'111421 f3f6ff 879fff 57f1c7',
  black:'101012 f8f6ee f85a4c e4fa50', aqua:'08253b e0f4ff 30ded8 7b96fa', violet:'28164c f2eaff b193ff ff82af',
  gold:'231f1c fff3cc f4be57 e47957', cream:'f4e6cb 34282e bb4431 208b7e', lime:'131614 edffd2 b8f83c 62bdd6',
  pink:'fcdce1 5f1939 d82056 7553ce', pop:'f6c83e 262233 da403a 255cbe', sepia:'ead8a5 432e24 aa4b29 63775d',
  mono:'f9f9f5 171719 606062 969698', night:'0c132d e1faff 26c3ff ff529b', ocean:'2557d8 ffffff a4eaff ffd85d',
  ruby:'27131c ffeef2 fd2055 ffbe45', orchid:'5625b8 fff8ff ffe045 ed70c2', smoke:'d2d5d8 19191b 5c6379 ea4b25',
  orange:'ff671b 201a19 ffffff ffe45a', leaf:'edf0bd 17392f 338866 c06d35', paper:'f9f2e4 2e2925 e06033 075aa1'}
const [bg,ink,key,alt]=palettes[plan.palette].split(' ').map(v=>'#'+v)
const rand=i=>{let s=sin(i*832.9+n*943.791)*67390;return s-floor(s)}
const ease=v=>max(0,min(1,v))**2*(3-2*max(0,min(1,v)))
const each=(count,fn)=>{for(let i=0;i<count;i++)fn(i)}
function at(x,y,scale,angle,draw){g.save();g.translate(x,y);g.rotate(angle);g.scale(scale,scale);draw();g.restore()}
function paint(fill,line,w){if(fill){g.fillStyle=fill;g.fill()}if(line){g.strokeStyle=line;g.lineWidth=w;g.stroke()}}
function rect(x,y,w,h,r,fill,line=null,lw=1){g.beginPath();g.roundRect(x,y,w,h,r);paint(fill,line,lw)}
function oval(x,y,w,h,fill,line=null,lw=1){g.beginPath();g.ellipse(x,y,abs(w),abs(h),0,0,TAU);paint(fill,line,lw)}
const dot=(x,y,r,c,l=null,w=1)=>oval(x,y,r,r,c,l,w)
function path(points,c,w=1,f=null){g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));if(f)g.closePath();paint(f,c,w)}
function line(x,y,a,b,c,w=1){path([[x,y],[a,b]],c,w)}
function text(s,x,y,sz,c=ink,weight=700,pos='center',width=420,font='system-ui'){
  g.font=weight+' '+sz+'px '+font;g.fillStyle=c;g.textAlign=pos;g.textBaseline='middle';g.fillText(s,x,y,width)}
function grad(x,y,w,h,...colors){const f=g.createLinearGradient(x,y,w,h);colors.forEach((c,i)=>f.addColorStop(i/(colors.length-1),c));return f}
function ball(x,y,r,a,b){let f=g.createRadialGradient(x-r*.45,y-r*.55,r*.04,x,y,r);[["#ffffff",0],[a,.35],[b,.94],[a,1]].forEach(([c,t])=>f.addColorStop(t,c));dot(x,y,r,f)}
const seq=(count,fn)=>Array.from({length:count},(_,i)=>fn(i))
function polar(r,a){return [cos(a)*r,sin(a)*r]}
function grid(w=20,color=ink+'16'){each(32,i=>line(-300+i*w,-165,-300+i*w,165,color));each(18,i=>line(-290,-160+i*w,290,-160+i*w,color))}
function cursor(x,y){at(x,y,1,0,()=>path([[0,0],[6,21],[11,14],[22,12]],bg,1,key))}
function icon(x,y,s,a,c=key){at(x,y,s,a,()=>each(3,i=>at(0,0,1,i*TAU/3,()=>rect(-8,-30,16,30,8,[c,alt,ink][i]))))}
function label(s,x,y,c=key){let w=max(28,s.length*10+18);rect(x-w/2,y-10,w,20,8,c);text(s,x,y,10,bg,700)}
function face(x,y,s,a=0,c=alt){at(x,y,s,a,()=>{
  oval(0,26,26,13,c);dot(0,0,17,bg,ink,1.5);g.beginPath();g.arc(0,-3,17,3.05,6.45);paint(ink)
  dot(-6,2,1.6,ink);dot(6,2,1.6,ink);path([[-4,8],[0,10],[4,8]],ink,1.5)
})}
function landscape(x,y,w,h,p){
  g.save();rect(x,y,w,h,4,grad(x,y,x,y+h,key,alt+'99'));g.clip()
  dot(x+w*(.65+.13*p),y+h*(.3-.1*p),h*.145,'#fff4c1')
  each(3,j=>path([...seq(17,i=>[x+i*w/16,y+h*(.42+.17*j+.11*sin(i*1.53+p+j)+.047*sin(i*2.5))]),[x+w,y+h],[x,y+h]],null,1,[bg+'b0',key,ink][j]))
  g.restore()
}
function graph(mode,p){
  let vals=seq(7,i=>.2+i*.09+rand(i)*.3)
  each(5,i=>line(-135,56-i*29,140,56-i*29,ink+'25'))
  each(7,i=>{text('0'+(i+1),-120+i*40,70,9,ink,500)
    if(mode==='bars'){const h=vals[i]*118*ease(2*p-i*.13);rect(-133+i*40,56-h,26,h,3,i===6?alt:key)}})
  if(mode!=='bars'){
    const points=vals.map((v,i)=>[-120+i*40,56-v*115])
    g.save();rect(-140,-86,25+260*ease(1.4*p),155,0,null);g.clip()
    path([...points,[120,56],[-120,56]],null,1,grad(0,-60,0,56,key+'80',key+'00'))
    path(points,key,3)
    points.forEach(([x,y])=>dot(x,y,4,bg,key,2))
    const i=min(6,floor(8*p)),[x,y]=points[i];label(String(round(vals[i]*100)),x,y-18,ink)
    if(mode==='hover')cursor(x,y+2)
    g.restore()
  }
}
function card(x,y,w,h,title,p,color=key){
  rect(x+2,y+4,w,h,8,ink+'14');rect(x,y,w,h,8,bg,ink+'55')
  dot(x+12,y+13,4,color);text(title,x+23,y+13,10,ink,650,'left',w-31)
  each(3,i=>rect(x+9,y+26+i*7,(w-18)*(1-i*.125)*ease(p*3-i*.35),3,1.5,ink+'55'))
}
const controls=['prompt','search','chat','code','deck','site','editor','agenda','table','slider','inbox','board','task','mobile','tablet','screen','docs','files','form','pick','report','timeline','palette','window','switch','voice','export','clock','mail','review','article','source','diff','sync','tasklist','pay','tasks','keyboard']
function panel(mode,p,step=0){
  const h=mode==='mobile'?206:164,w=mode==='mobile'?105:mode==='tablet'?216:312,x=-w/2,y=-h/2
  const options=['蓝调 · 海岸','晨光 · 山谷','暖色 · 砂岩'],title=plan.title
  if(['prompt','search','voice'].includes(mode)){
    const wide=ease(p*1.7)
    icon(0,-48,.8,p*1.3)
    rect(-110-50*wide,-8,220+100*wide,46,22,bg,ink+'67')
    if(mode==='voice'){
      each(45,i=>{let h=1+13*abs(sin(i*1.72+p*7))*ease(60*p-i);line(-128+i*5,15-h,-128+i*5,15+h,key,2)})
    }else{text((mode==='search'?'查找  ':'制作  ').concat(title).slice(0,1+floor(p*20))+'│',-95-50*wide,15,17,ink,550,'left',218)}
    dot(86+50*wide,15,16,key);text('↗',86+50*wide,15,18,bg)
    if(mode==='search')each(3,i=>label(['按日期','按主题','按来源'][i],(i-1)*78,72-12*wide,ink))
    return
  }
  if(mode==='keyboard'){each(3,j=>each(10-j,i=>{let c=i===floor(10*p)&&j===floor(30*p)%3
    rect((i-5)*33+j*15,(j-1.4)*34+6*c,30,30,5,c?key:bg,ink+'66');text('QWERTYUIOPASDFGHJKL;ZXCVBNM,.'[j*10+i],(i-5)*33+j*15+15,(j-1.4)*34+15+6*c,12,c?bg:ink)}));return}
  rect(x+3,y+7,w,h,14,ink+'17');rect(x,y,w,h,14,bg,ink+'80',mode==='mobile'?3:1)
  if(mode==='mobile'){
    rect(-14,y+5,28,5,3,ink);text(title,0,y+29,13,ink,750,'center',82)
    landscape(-44,-57,88,59,p);each(3,i=>rect(-41,14+i*11,80-9*i,4,2,ink+'66'))
    label(p<.58?'查看':'完成',0,69,p<.58?key:ink);dot(30,67,13+17*p,null,key+'78',2);return
  }
  each(3,i=>dot(x+13+i*9,y+12,2.6,[alt,key,ink][i]))
  text(title,0,y+12,10,ink,650,'center',w-100);line(x,y+23,-x,y+23,ink+'2c')
  const enter=ease(1.65*p)
  if(mode==='editor'||mode==='site'||mode==='deck'||mode==='timeline'||mode==='tablet'||mode==='palette'){
    let deck=mode==='deck',timed=mode==='timeline',site=mode==='site',left=site?-135:x+57
    if(!site)each(4,i=>{rect(x+10,-49+i*31,34,24,4,i===floor(p*4)?key+'44':ink+'10',ink+'42')
      if(deck)landscape(x+12,-47+i*31,30,20,p+i);else icon(x+27,-37+i*31,.25,i+p)})
    if(site){text(title,-130,-7,24,ink,700,'left',128);label('了解更多',-95,32);landscape(10,-44,132,107,p)}
    else if(timed){
      landscape(-88,-48,223,75,p);dot(-76+192*enter,-4+15*sin(p*TAU),12,alt,bg,2)
      each(7,i=>rect(-87+i*31,38,28,19,3,i%3?key+'6f':alt+'88'));line(-76+192*enter,31,-76+192*enter,68,ink,2)
    }else{
      landscape(left,-45,w-75,108,p)
      if(mode==='editor'){
        const a=-8+28*enter;rect(a-39,-30,78,77,0,null,bg,1)
        each(4,i=>rect(a-42+78*(i%2),-33+77*floor(i/2),6,6,1,bg,key));cursor(a+39,48)
      }
      if(mode==='palette')each(4,i=>dot(-38+i*44,41,17,[bg,key,alt,ink][i],bg,2))
      if(deck)text('0'+(1+floor(p*4)),17,2,55,bg,800)
    }
    return
  }
  if(mode==='chat'||mode==='mail'||mode==='inbox'){
    if(mode==='inbox'){each(4,i=>{const a=-39+i*31;rect(-143,a-12,286,26,5,i===floor(p*4)?key+'37':ink+'09')
      face(-124,a-2,.32,i*.28);text([title,'补充资料','图片附件','本周记录'][i],-102,a,11,ink,600,'left');text('0'+(i+4)+':15',112,a,9)})}
    else each(3,i=>{if(p*4<i)return;let a=-36+i*42,b=i%2?52:-45
      face(b+(i%2?99:-99),a-6,.52,i*.3,i%2?alt:key)
      rect(b-77,a-15,154,30,12,i%2?ink:key);text([title+'？','收到，正在整理。','已添加到记录'][i],b,a,12,bg,650,'center',139)})
    return
  }
  if(mode==='code'||mode==='diff'){
    const code=['const palette = [','  sky, coral, sand',']','scene.draw({','  palette, frame: 24','})','export default scene']
    each(7,i=>{if(p*10<i)return;let a=-43+i*17;const c=mode==='diff'&&[1,4].includes(i)
      if(c)rect(-140,a-7,275,15,3,(i===1?alt:key)+'39')
      text(i+1,-130,a,10,ink,400);text((c?(i===1?'- ':'+ '):'  ')+code[i],-114,a,11,i%3===0?key:ink,600,'left',240,'monospace')})
    return
  }
  if(mode==='agenda'||mode==='clock'){
    each(7,i=>{text('一二三四五六日'[i],-120+i*40,-45,11,ink)
      each(4,j=>{let x=-120+i*40,y=-20+j*26,sel=i===n%5&&j<1+floor(p*5)
        rect(x-16,y-10,32,20,4,sel?key:ink+'0d');text(j*7+i+1,x,y,10,sel?bg:ink)})})
    if(mode==='clock')label('每周  09:30',64,41,ink)
    return
  }
  if(mode==='docs'||mode==='article'||mode==='report'||mode==='source'){
    text(title,-135,-34,19,ink,750,'left',175)
    each(7,i=>rect(-134,-13+i*11,(mode==='docs'?250:136)*(1-i%3*.12)*ease(p*4-.26*i),4,1,ink+'47'))
    if(mode==='report')at(74,14,.46,0,()=>graph('bars',p))
    if(['article','source'].includes(mode))landscape(18,-42,115,101,p)
    return
  }
  if(mode==='files'){
    each(4,i=>at(-100+67*i,0,1,.04*sin(i+p*6),()=>{
      rect(-26,-32,52,62,4,ink+'11',ink+'65')
      if(i%2)landscape(-22,-23,44,35,p)
      else each(5,j=>rect(-15,-23+j*9,30-3*j,3,1,key))
      text('0'+(i+1),0,45,11,ink)
    }));return
  }
  if(mode==='tasks'){
    each(3,i=>{const y=-41+42*i;face(-120,y,.48,i*.1);text(['准备','制作','验收'][i],-74,y,11)
      rect(-46,y-6,170,12,5,ink+'23');rect(-46,y-6,170*ease(1.8*p-.4*i),12,5,i===0?alt:key)})
    return
  }
  if(['board','window'].includes(mode)){
    each(3,i=>{text(['待办','进行中','已完成'][i],(i-1)*98,-45,11)
      card(-142+i*98,-29,88,51,[title,'设计稿','记录'][i],p,key)})
    card(-142+196*enter,26,88,50,'新任务',p,alt);return
  }
  if(mode==='table'||mode==='pay'){
    each(4,i=>{let a=-39+i*31;line(-139,a+14,138,a+14,ink+'30');text(['项目','海湾','城南','山谷'][i],-134,a,11,ink,500,'left')
      each(3,j=>text(i===0?['一月','二月','三月'][j]:String(floor(enter*(80+90*rand(i*4+j)))),-30+65*j,a,12,j===2?key:ink))})
    return
  }
  if(mode==='slider'||mode==='switch'||mode==='form'){
    each(3,i=>{let a=-31+43*i,r=ease(p*3-i);text(['色调','对比','细节'][i],-131,a,12,ink,600,'left')
      if(mode==='switch'){rect(62,a-11,48,22,11,r>.5?key:ink+'44');dot(74+r*24,a,9,bg)}
      else{line(-68,a,94,a,ink+'23',5);line(-68,a,-68+156*r,a,key,5);dot(-68+156*r,a,8,bg,key,2);text(round(100*r)+'%',124,a,10)}})
    return
  }
  each(3,i=>{let a=-31+42*i,sel=3.8*p>i+1;rect(-136,a-16,272,32,6,sel?key+'18':ink+'0b',ink+'19')
    dot(-116,a,7,sel?key:bg,key);if(sel)text('✓',-116,a,11,bg)
    text((mode==='pick'?options:['整理素材','更新文档','导出成果'])[i],-96,a,12,ink,600,'left')
    text(sel?'已完成':'等待',103,a,10,sel?key:ink)})
  cursor(84,-33+42*min(2,floor(p*3)))
}
function nodes(mode,p){
  const count=mode==='loop'?6:8,org=mode==='tree'||mode==='flow'
  const pts=seq(count,i=>org?[i===0?-155:i<=2?-39:110,i===0?0:i<=2?(i-1.5)*102:(i-5)*45]:
    [148*cos(i*TAU/count+.6*p),81*sin(i*TAU/count+.6*p)])
  for(let i=0;i<count;i++){
    let a=org?pts[i<3?0:(i<5?1:2)]:mode==='loop'?pts[(i+1)%count]:[0,0],b=pts[i]
    let d=(p*2+.23*i)%1
    line(...a,...b,key+'80',2);dot(a[0]+(b[0]-a[0])*d,a[1]+(b[1]-a[1])*d,3,alt)
  }
  if(!org&&mode!=='loop'){dot(0,0,34,bg,ink,1);icon(0,0,.7,p)}
  pts.forEach(([x,y],i)=>{
    if(mode==='team')face(x,y,.65,i*.2,i%2?key:alt)
    else if(org)label(['起点','方案甲','方案乙','草稿','归档','确认','复核','完成'][i],x,y,i<=p*count?key:ink)
    else{dot(x,y,17,bg,key,2);text(String(i+1),x,y,14,ink)}})
  if(mode==='loop'){const a=floor(p*count),u=p*count-a,[x,y]=pts[a],[xx,yy]=pts[(a+1)%count];dot(x+u*(xx-x),y+u*(yy-y),8,alt)}
}
function motion(mode,p,step){
  const a=p*TAU,u=ease(p*1.5)
  if(controls.includes(mode))return panel(mode,p,step)
  if(['loop','team','tree','flow','network'].includes(mode))return nodes(mode,p)
  if(['bars','graph','hover'].includes(mode))return graph(mode,p)
  switch(mode){
    case 'compare':case 'pair':
      each(2,i=>at((i-.5)*210,0,.62,0,()=>panel(mode==='pair'?(i?'site':'code'):'tasklist',p*(i?1.25:.66))));break
    case 'phone':
      each(4,i=>at((i-1.5)*106,15*sin(a+i),.88,0,()=>panel('mobile',(p+i*.2)%1)));break
    case 'layers':case 'stack':
      each(4,i=>at(35*i-55+(1-u)*84,-42+i*28,.7+.05*i,mode==='layers'?-.15:i*.05,()=>panel(['docs','report','editor','site'][i],p)));break
    case 'cards':case 'queue':
      each(5,i=>at((i-1.4-p)*146,7*sin(a+i),1,mode==='queue'?-.08:.02,()=>{card(-65,-65,130,130,plan.title,p);landscape(-58,-8,116,65,p+i)}));break
    case 'people':each(5,i=>face(71*(i-2),12*sin(i+a),1.32+.23*cos(i+a),.15*sin(a+i),i%2?key:alt));break
    case 'portrait':face(-84,-11,2.5,.09*sin(a));card(-3,-33,170,65,plan.title,p);break
    case 'scene':landscape(-241,-137,482,274,p);break
    case 'photo':at(0,0,.8+.2*u,.18-.24*u,()=>{rect(-133,-93,266,185,2,'#fff',ink+'34');landscape(-123,-83,246,146,p)});break
    case 'rays':case 'orbit':case 'sun':case 'moon':
      each(65,i=>{let r=(44+rand(i)*178+p*(mode==='rays'?200:24))%222,t=i*3.422+p*.3
        line(...polar(r,t),...polar(r+(mode==='rays'?r*.28:2),t),i%2?key:alt,1.2)})
      if(mode==='orbit')each(4,i=>oval(0,0,78+i*32,26+i*17,null,key+'90'))
      ball(0,0,36+22*u,alt,key)
      if(mode==='moon')dot(24+23*p,-13,51,bg)
      break
    case 'sphere':case 'glass':case 'planet':
      each(5,i=>{let x=(i-1.5-p)*141;ball(x,0,36+31*max(0,1-abs(x/148)),i%2?key:alt,ink)})
      if(mode==='glass')each(10,i=>rect(-125+26*i,-83,22,166,5,'#ffffff26','#ffffff80'))
      break
    case 'heart':case 'wave':case 'sound':
      each(75,i=>{const t=i/75*TAU,z=mode==='heart'?u:0
        let h=(5+abs(sin(i*.3+a))*57)*(1-z)+4,x=(i-37)*5*(1-z)+z*95*sin(t)**3,y=-z*(76*cos(t)-30*cos(2*t)-12*cos(3*t)-6*cos(4*t));line(x,y-h,x,y+h,i%2?alt:key,3)})
      break
    case 'horizon':case 'gradient':case 'fluid':
      each(38,j=>path(seq(65,i=>[8*i-255,mode==='horizon'?i**2*.04-i*2.56+42+j*2+8*sin(a):j*4-65+52*sin(i*.088+a+j*.061)+27*cos(i*.1-a)]),j%3?key+'90':alt+'a0',1.2))
      if(mode!=='fluid')text(plan.title,0,-9,36,ink);break
    case 'particles':case 'burst':case 'scatter':
      each(240,i=>{let q=mode==='scatter'?p:mode==='burst'?sin(p*3):1-u,t=i*1.942+q*2,r=(i%6)*9+42
        dot(cos(t)*r+q*(rand(i)-.5)*414,sin(t)*r+q*(rand(i+7)-.5)*270,1+rand(i)*3,i%3?key:alt)});break
    case 'coin':case 'coins':
      each(mode==='coin'?1:3,i=>at(mode==='coin'?0:(i-1)*122,cos(a+i)*14,1,.16*sin(i+a),()=>{
        const w=8+39*abs(cos(a+i));oval(4,3,w,51,ink);oval(0,0,w,51,alt,bg,2);text('✦',0,0,46,ink,900,'center',w*1.3)}));break
    case 'stamp':case 'logo':case 'brand':case 'duo':case 'mark':
      if(mode==='duo'){icon(-80,0,1.6+.18*sin(a),a*.12);icon(80,0,1.7,-a*.12,ink);text('×',0,0,26)}
      else{icon(0,mode==='mark'?0:-20,1.4+u,mode==='stamp'?-.35:a*.35)
        if(mode!=='mark')text(plan.title,0,79,24,ink)}
      break
    case 'type':case 'giant':case 'digits':case 'end':case 'headline':case 'repeat':case 'count':
      if(mode==='repeat')each(5,i=>text(plan.title,(i%2?1:-1)*50*sin(a),(i-2)*52,56,i===2?ink:key))
      else if(mode==='count')text(3-floor(3*p),0,0,175-37*((3*p)%1),ink,850)
      else if(mode==='digits')text(round(100*u)+'%',0,0,111,key,900)
      else at(0,mode==='end'?-22:0,(mode==='giant'?2.5-1.5*u:.77+.23*u),0,()=>{
        if(mode==='giant')each(9,i=>text(plan.title,10-i,12-i,78,key,900))
        text(plan.title,0,0,mode==='type'?56:73,ink,850)
        if(mode==='end')label('开始体验  ↗',0,71,key)
        else line(-164,51,-164+328*p,51,alt,3)
      })
      break
    case 'shapes':case 'grid':case 'tile':
      each(15,i=>{let x=i%5,y=floor(i/5)
        at((x-2)*71,(y-1)*70,.94,.3*sin(a+i),()=>{
        rect(-34,-34,68,68,mode==='tile'?14:1,[key,alt,ink][(i+n)%3])
        if(i%3===1)dot(0,0,13+9*sin(a+i),bg)
        else if(i%3===2)path([[-22,22],[21,-20],[20,19]],null,1,bg)
        else icon(0,0,.69,a,bg)})});break
    case 'path':case 'bezier':
      let pts=seq(90,i=>[-160+i*3.6,65*sin(i*.089+a*.35)])
      path(pts,ink+'40',1);path(pts.slice(0,1+floor(p*89)),key,4)
      each(7,i=>dot(...pts[13*i],4,alt));cursor(...pts[floor(p*89)]);break
    case 'compass':
      each(60,i=>line(...polar(i%5?79:70,TAU*i/60),...polar(82,TAU*i/60),ink,1.5))
      dot(0,0,88,null,key,2);line(0,0,...polar(66,a*.8),alt,5);dot(0,0,6,ink);break
    default:return specialty(mode,p,step)
  }
}
function draw(t){
  g.reset();g.lineJoin='round';g.lineCap='round';g.translate(240,135)
  if (typeof drawStudy==='function') return drawStudy(max(0,min(1,t/plan.duration)))
  const f=Math.min(plan.cuts.length-.00001,t*plan.cuts.length/plan.duration),k=floor(f),p=f-k
  const shot=plan.cuts[k]
  rect(-240,-135,480,270,0,bg)
  if(['night','aqua','violet','dark','gold','orchid','lime'].includes(plan.palette)){
    const x=120*cos(t),y=60*sin(.75*t)
    const f=g.createRadialGradient(x,y,0,x,y,280);f.addColorStop(0,key+'46');f.addColorStop(1,bg+'00')
    rect(-240,-135,480,270,0,f)
  }
  if(['blue','smoke','ocean'].includes(plan.palette))grid(24)
  const v=k?1-ease(p*6):0
  at((n%3===0?55:0)*v,(n%3===1?40:0)*v,1-.03*cos(Math.PI*p)+.11*v,(n%3===2?.13:0)*v,()=>motion(shot,p,k))
  if([58,59,60,68,72,115,130,153].includes(n)){
    const c=document.createElement('canvas'); c.width=120;c.height=68
    const low=c.getContext('2d',{willReadFrequently:true});low.drawImage(canvas,0,0,120,68)
    if(n===72){
      const pix=low.getImageData(0,0,120,68),d=pix.data
      for(let i=0;i<d.length;i+=4){const t=(i/4)%2===0?110:148;d[i]=d[i+1]=d[i+2]=(d[i]+d[i+1]+d[i+2])/3>t?248:14}
      low.putImageData(pix,0,0)
    }
    g.imageSmoothingEnabled=false;g.drawImage(c,-240,-135,480,270)
  }
  if([2,37,53,63,64,65,90].includes(n)){
    each(54,i=>dot(rand(i+floor(t*12))*480-240,rand(i*4+floor(t*12))*270-135,1.2,ink+'83'))
    for(let j of [-1,1])each(12,i=>rect(221*j,-148+24*i+24*((t*4)%1),10,15,2,ink))
  }
  if([1,2,5,8,86,87,90,94].includes(n)){
    rect(-215,78,225,36,2,ink);text(plan.title,-200,96,18,bg,700,'left',193)
  }
  if(k&&p<.12){let q=ease(p/.12);rect(68+172*q,-135,172*(1-q),270,0,[key,alt,ink][k%3])}
}
if(plan.family==='openmotion'){
  const {mountOpenMotion}=await import('./runtime/openmotion.mjs')
  canvas.dataset.compositionId=id;canvas.dataset.duration=plan.duration
  window.__timelines={[id]:{pause(){},seek:draw}};mountOpenMotion(canvas)
}else if(plan.family==='anidoodle'){
  const {mountAnidoodle}=await import('./runtime/anidoodle.mjs')
  mountAnidoodle({canvas,duration:plan.duration,fps:24,renderFrame:f=>draw(f/24)})
}else if(plan.family==='anatomy'){
  const {mountAnatomy,anatomy}=await import('./runtime/anatomy.mjs')
  window.geometry=anatomy
  await mountAnatomy({duration:plan.duration,draw})
}else{
  window.DUR=plan.duration;window.render=draw;window.READY=true
}
function specialty(mode,p,k){
  const a=p*TAU,q=ease(p*1.55),v=plan.cuts.find(x=>goods.includes(x))||'can'
  switch(mode){
    case 'deal':case 'price':case 'tag':case 'sale':case 'last':
      if(mode==='deal'){at(-92,0,.88,-.16,()=>product(v,p));at(91,0,.75,0,()=>{text(plan.title,0,-49,28,ink);text('¥ '+(49+n%38),0,7,57,ink);label('样品展示',0,60)})}
      else if(mode==='tag')at(0,0,.72+.24*q,.32*sin(a),()=>{
        path(seq(48,i=>polar(i%2?82:100,TAU*i/48)),null,1,alt);text('−20%',0,-6,45,bg,900);text('样品',0,30,14,bg)})
      else if(mode==='price'){text(plan.title,0,-57,24);text('¥ '+round((49+n%38)*q),0,12,94,key);text('样品展示',0,84,12)}
      else at(0,0,.8+.25*q,-.15+.15*q,()=>{text(mode==='sale'?'SALE':'LAST DAY',0,0,88,ink,900);label(plan.title,0,80,key)})
      break
    case 'stripes':case 'bands':case 'glitch':
      each(mode==='glitch'?23:4,i=>{const h=mode==='glitch'?12:69;let x=70*sin(a*(2+i%3)+i)
        rect(-260+x,-139+i*h,520,h,0,[key,ink,alt][i%3]);if(h>40)text('FRIDAY     SALE      FRIDAY',x,-104+i*h,39,bg,900)})
      if(mode==='glitch')text(plan.title,0,0,66,bg);break
    case 'torch':rect(-240,-135,480,270,0,'#101010');path([[-232,-80],[65+90*p,-76],[22+90*p,101]],null,1,alt+'65');at(58,0,1,.2,()=>product(v,p));break
    case 'rack':each(3,i=>at((i-1)*150,24*sin(a+i),.63,.07*sin(a+i),()=>{rect(-108,-139,216,278,21,bg,key,3);product(goods[(n+i)%goods.length],p)}));break
    case 'gift':case 'bag':case 'hoodie':case 'watch':case 'can':case 'pack':case 'shoe':case 'bottle':case 'audio':case 'notebook':
      at(0,8*sin(a),.92+.11*q,.14*cos(a),()=>product(mode,p));break
    default:return illustration(mode,p,k)
  }
}
function product(mode,p){
  const metal=grad(-67,-22,65,26,ink,key,'#ffffff',alt,ink)
  const body=grad(-60,-20,71,65,key,alt)
  oval(0,87,88,6,ink+'22')
  switch(mode){
    case 'can':case 'bottle':
      rect(-38,-69,76,148,mode==='can'?9:22,metal,ink);rect(-38,-39,76,91,0,key)
      if(mode==='bottle'){rect(-15,-87,30,25,4,ink);rect(-18,-90,36,9,3,alt)}
      else oval(0,-66,35,4,ink)
      icon(0,-7,.8,p);text('MIST',0,30,16,bg,900);break
    case 'audio':
      g.beginPath();g.arc(0,-11,67,Math.PI,TAU);paint(null,ink,15)
      for(const i of [-1,1])at(i*62,18,1,i*-.21,()=>{rect(-17,-36,34,77,15,body,ink,4);rect(i*15-7,-20,14,39,6,ink)});break
    case 'watch':
      rect(-29,-91,58,177,12,body,ink);rect(-52,-58,104,109,19,metal,ink,2)
      rect(-46,-52,92,96,16,ink);text('08:1'+floor(10*p),0,-8,27,bg,700)
      each(7,i=>rect(-26+i*8,18-12*rand(i),4,8+12*rand(i),2,key));break
    case 'hoodie':
      path([[-37,-55],[-80,-37],[-105,22],[-73,36],[-55,6],[-57,77],[57,77],[55,6],[73,36],[105,22],[80,-37],[37,-55]],ink,2,body)
      oval(0,-55,37,31,key,ink,2);oval(0,-49,24,16,ink);each(2,i=>line(i*27-13,-38,i*29-15,0,bg,2));rect(-35,25,70,32,8,key,ink)
      break
    case 'shoe':
      path([[-105,21],[-91,-47],[-72,-48],[-51,-26],[-24,-31],[-1,-49],[45,-6],[92,9],[111,37],[-102,37]],ink,3,body)
      rect(-106,24,218,19,9,bg,ink,3);each(4,i=>line(-14+i*10,-20+i*6,7+i*10,-35+i*6,ink,4));icon(-55,1,.63,p);break
    case 'notebook':rect(-102,-74,204,130,8,metal,ink,2);landscape(-96,-68,192,117,p);rect(-123,56,246,10,4,ink);text('08',0,-8,53,bg);break
    default:
      if(mode!=='gift'){g.beginPath();g.arc(0,-37,34,Math.PI,TAU);paint(null,ink,7)}
      rect(-65,-46,130,121,mode==='pack'?23:7,body,ink,2)
      if(mode==='gift'){rect(-73,-62,146,29,5,alt,ink,2);rect(-11,-62,22,135,1,ink);each(2,i=>oval(i*43-21,-77,21,14,null,ink,5))}
      else if(mode==='pack'){rect(-51,6,102,55,12,key,ink,2);line(-37,17,37,17,bg,3)}
      else{text('SALE',0,5,30,bg,800);text('20%',0,37,20,bg)}
  }
}
function isobox(x,y,z,w,d,h,c){
  const projection={origin:[0,61],scale:.93}
  const vertex=(a,b,t)=>window.geometry?geometry.iso([a,b,t],projection):[(a-b)*.83,61+(a+b)*.415-t]
  const A=vertex(x,y,z+h),B=vertex(x+w,y,z+h),C=vertex(x+w,y+d,z+h),D=vertex(x,y+d,z+h)
  path([D,C,vertex(x+w,y+d,z),vertex(x,y+d,z)],ink,.8,c)
  path([C,B,vertex(x+w,y,z),vertex(x+w,y+d,z)],ink,.8,c)
  path([C,B,vertex(x+w,y,z),vertex(x+w,y+d,z)],null,0,'#00000033')
  path([A,B,C,D],ink,.9,c);path([A,B,C,D],null,0,'#ffffff4f')
}
function dial(x,y,z,p){
  at(x,y,z,0,()=>{
    dot(0,0,52,bg,ink,3);each(36,i=>line(...polar(i%3?43:38,i*TAU/36),...polar(47,i*TAU/36),ink,1))
    line(0,0,...polar(35,-3.8+4.6*p),key,4);dot(0,0,5,ink)
    text(round(100*p),0,24,11,ink,650)})
}
function mechanics(mode,p){
  const u=.5-.5*cos(p*TAU),q=ease(1.4*p),push=32*u
  grid(24)
  if(mode==='iso'||mode==='brick'||mode==='factory'){
    each(4,i=>{
      const z=18*i+13*i*u
      isobox(-59,-50,z-34,118,100,14,[key,alt,bg,key][i])
      if(mode==='brick')each(3,j=>oval(7+(j-1)*26,34-z+(j-1)*12,10,5,key,ink))})
    if(mode==='factory')each(4,i=>at(304*((i*.25+p)%1)-152,68,.29,0,()=>product('gift',p)))
    return
  }
  if(mode==='ripple'){
    isobox(-94,-94,-40,188,188,17,key)
    g.save();g.translate(0,80);g.scale(1,.5)
    path([[0,-151],[151,0],[0,151],[-151,0]],ink,1);g.clip()
    for(const x of [-48,48])each(8,i=>dot(x,0,(i+p)*21,null,bg,2))
    g.restore();for(const x of [-48,48])line(x,-76+u*8,x,80,key,4)
    return
  }
  if(mode==='drops'){
    isobox(-98,-85,-25,196,170,12,ink)
    each(6,i=>{let x=((i%3)-1)*66-(floor(i/3)-.5)*56,y=74+((i%3)-1)*33+(floor(i/3)-.5)*28
      oval(x,y,29,15,bg,ink);let d=16-14*u+.7*i
      if(d<7)ball(x,y,13,alt,key);else for(let j of [-1,1])ball(x+d*j,y,8,key,alt)})
    return
  }
  if(['button','rig','probe'].includes(mode)){
    isobox(-73,-55,-24,146,110,20,ink)
    const low=52,high=-63+push
    path(seq(190,i=>[24*sin(i*TAU/19),high+(low-high)*i/189]),alt,4)
    rect(-7,-95+push,14,142-push,3,ink);oval(0,high,45,18,key,ink,2);oval(0,high-8,45,18,bg,ink,2)
    if(mode==='button')oval(0,high-12,33,13,alt,ink)
    if(mode==='rig')isobox(-24,-24,149-push,48,48,22,key)
    if(mode!=='button')dial(-125,-23,.96,u)
    return
  }
  if(mode==='turn'){
    isobox(-64,-61,-33,128,122,25,ink)
    oval(0,54,53,26,key,ink);oval(0,24,53,25,alt,ink)
    let x=47*cos(2.8*u-2),y=24+23*sin(2.8*u-2)
    line(0,24,x,y,bg,5);line(136,-56,83,-95+28*u,ink,21)
    line(83,-95+28*u,x,y,ink,11);dot(83,-95+28*u,14,key,ink,2);dot(x,y,9,bg,ink)
    return
  }
  if(mode==='stand'){
    for(let i of [-1,1])rect(74*i-6,-78,12,148,2,ink)
    rect(-88,-81,176,15,3,key)
    path([[-38,-65],[-24,-20],[-49,14],[49,14],[24,-20],[38,-65]],ink,2,alt)
    each(15,i=>line((i-7)*4,20,(i-7)*(7+u),65+22*sin(i+6*p),key+'96',3))
    return
  }
  if(mode==='computer'||mode==='arcade'){
    isobox(-70,-55,-39,140,110,125,key)
    rect(-64,-76,127,91,8,ink);if(mode==='computer'||p>.55)landscape(-57,-68,113,75,p)
    if(mode==='computer')each(12,i=>rect(-81+i*13,47+(i%2)*10,12,9,2,i===floor(12*p)?alt:bg,ink))
    else{line(-79,-62,-122,11,ink,5);line(-122,11,-87,59,ink,5)
      dot(-79-43*sin(q*Math.PI),-62+121*q,9,alt,ink,2);rect(-103,60+u*8,35,6,2,key)}
    return
  }
  throw Error('No apparatus '+mode)
}
function person(p,style){
  let q=p*TAU,step=sin(3*q),x=-146+270*p,y=37-abs(step)*5
  if(style==='runner'||style==='jump'){landscape(-246,-145,492,290,p);rect(-248,63,496,79,0,bg)}
  if(style==='shadow')path([[-210,-126],[x-87,76],[x+93,76]],null,1,alt+'57')
  if(style==='jump'||style==='pixel')y-=60*max(0,sin(7*p-2))
  line(-214,65,215,65,ink,2)
  const b=style==='host'?-72:x
  at(b,y,1,0,()=>{
    oval(0,26,33,4,ink+'2a')
    for(const s of [-1,1]){
      path([[0,-10],[7+s*step*12,7],[s*step*23,26],[s*step*23+9,26]],ink,4)
      path([[0,-45],[s*step*16,-30],[s*step*30,-16+s*step*13]],ink,4)
    }
    line(0,-10,0,-55,ink,6)
    if(style==='runner')rect(-15,-46,26,34,8,key,ink,2)
    at(1,-69,1,.17*step,()=>{dot(0,0,20,bg,ink,3);dot(4,-3,2,ink);dot(13,-3,2,ink);path([[5,6],[10,8],[15,4]],ink,1.8)})
  })
  if(style==='host')at(85,-23,.63,0,()=>graph('bars',p))
  if(style==='pixel'||style==='jump')each(4,i=>{if(x<24+i*44)dot(24+i*44,-21+8*sin(i+q),9,alt,ink,2)})
  if(style==='tv')each(75,i=>line(-240,i*4-143,240,i*4-143,ink+'3a',1))
  if(style==='myth')for(const x of [-183,183]){rect(x-12,-80,24,143,2,alt,ink);rect(x-25,-85,50,11,2,key,ink)}
}
function artwork(mode,p){
  const u=ease(min(1,1.4*p)),a=p*TAU
  const rough=['crayon','oil','chalk','pencil','ink','charcoal','etch','dots','stitch','risograph','wash','cut','water','stylus']
  const subject=mode.split('-')[0],style=mode.split('-')[1]
  const stroke=style==='chalk'?bg:ink
  if(style==='blue')grid(16,bg+'44')
  if(style==='stitch')dot(0,0,113,null,alt,8)
  if(style==='cut'||style==='collage'){g.shadowColor='#23140d52';g.shadowBlur=6;g.shadowOffsetX=3;g.shadowOffsetY=5}
  if(style==='crayon'||style==='pencil'||style==='chalk')g.setLineDash([3+u,1])
  if(style==='sketch'||style==='stylus'){
    g.save();rect(-194,-127,390*min(1,p*1.4),254,0,null);g.clip()
  }
  if(subject==='owl'||subject==='bird'){
    const simple=style==='draft'
    line(-132,85,145,65,ink,8)
    at(0,0,.92+.07*u,0,()=>{
      oval(0,12,66,77,simple?null:key,ink,3)
      for(let s of [-1,1]){
        oval(59*s,23,17,47,simple?null:alt,ink,2)
        path([[s*54,-40],[s*68,-91],[s*18,-69]],ink,2,simple?null:key)
      }
      oval(0,-26,76,54,simple?null:key,ink,3)
      for(let s of [-1,1]){
        dot(s*32,-26,29,simple?null:bg,ink,2)
        if(!simple){dot(s*30+5*sin(a),-27,14,ink);dot(s*30+3+5*sin(a),-33,4,bg)}
        each(3,i=>line(20*s+i*4,79,18*s+i*4,91,ink,3))
      }
      if(!simple){path([[-10,-8],[10,-8],[0,10]],ink,1,alt)
        each(12,i=>{let x=(i%4-1.5)*15,y=34+12*floor(i/4);path([[x-5,y],[x,y+4],[x+5,y]],bg,2)})}
    })
  }else if(subject==='balloon'){
    at(11*sin(a),36-54*p,.88,.13*sin(a),()=>{
      for(const s of [-1,1])line(s*48,-2,s*18,84,ink,2)
      oval(0,-25,68,76,key,ink,3);oval(0,-25,40,76,alt,ink,2);oval(0,-25,17,76,bg,ink)
      rect(-19,81,38,27,3,alt,ink,2)})
  }else if(subject==='flower'){
    line(0,108,0,0,ink,4)
    each(14,i=>at(0,0,.65+.36*u,i*TAU/14+a*.045,()=>oval(0,-49,16,41,i%2?key:alt,ink,1.4)))
    dot(0,0,28,bg,ink,2);each(25,i=>dot(...polar(i*.91,i*2.4),2,ink))
  }else if(subject==='sea'||subject==='fish'){
    dot(-89,-55,40,alt)
    each(4,j=>path([...seq(71,i=>[i*7-245,12+j*24+17*sin(i*.36+a+j*.6)]),[260,155],[-260,155]],ink,1.6,j%2?key:bg))
    if(subject==='fish')at(-133+259*p,30+16*sin(a),.85,.21*cos(a),()=>{
      path([[-55,0],[-91,31],[-91,-31]],ink,2,key);oval(0,0,63,30,alt,ink,2)
      dot(35,-4,7,bg,ink,2);dot(37,-3,3,ink);path([[-16,0],[16,0],[-13,18]],ink,1,bg)})
    else{
      path([[20,57],[43,-69],[70,-69],[90,57]],ink,2,bg);rect(36,-91,41,24,2,alt,ink,2)
      path([[43,-79],[-210,-52-42*sin(a)],[-210,-94-42*sin(a)]],null,1,alt+'a7')
    }
  }else if(subject==='fox'){
    at(0,0,1,.16*sin(a),()=>{
      path([[0,85],[-87,-9],[-98,-103],[-34,-58],[34,-58],[98,-103],[87,-9]],ink,2,key)
      path([[-83,-10],[-21,3],[0,45],[21,3],[83,-10],[0,81]],ink,1,bg)
      dot(0,56,12,ink);for(let s of [-1,1])dot(35*s,3,7,ink)})
  }else if(subject==='mountain'){
    dot(91,-55,36+8*u,alt)
    each(4,i=>path([[i*110-303,91],[i*110-137+8*sin(a+i),-57+28*sin(i*7)],[i*110-22,91]],ink,1,[key,ink,alt,key][i]))
    if(style==='ink')rect(152,46,23,29,1,'#a1372a')
  }else if(subject==='watch')dial(0,0,1.9,p)
  else if(subject==='moon'){each(5,i=>{let x=(i-2)*82;dot(x,0,33,ink);dot(x-42+18*i+9*sin(a),-4,32,bg)})}
  else throw Error('No subject '+mode)
  if(style==='sketch'||style==='stylus')g.restore()
  g.shadowColor='transparent';g.setLineDash([])
  if(rough.includes(style)){
    const points=style==='dots'||style==='risograph'||style==='etch'
    each(points?1400:430,i=>{
      const x=points?(i%50-25)*8:rand(i)*444-222,y=points?(floor(i/50)-14)*8:rand(i+321)*224-112
      const c=(style==='chalk'?ink:style==='ink'?ink:[ink,key,alt][i%3])+(points?'43':'39')
      if(style==='dots'||style==='risograph')dot(x,y,.5+rand(i)*1.7,c)
      else if(style==='water'||style==='wash')oval(x,y,10*rand(i),6,colorAlpha(c,'11'))
      else line(x,y,x+(style==='stitch'?4:style==='oil'?11:7),y+(style==='oil'?3:-8),c,style==='oil'?3:1)})}
  if(style==='collage'){rect(-87,-102,63,15,1,alt+'98');rect(36,89,77,12,1,alt+'98')}
}
function illustration(mode,p,k){
  if(['probe','button','computer','arcade','ripple','rig','drops','turn','stand','iso','brick','factory'].includes(mode))return mechanics(mode,p)
  if(['stick','jump','pixel','runner','shadow','myth','tv','host'].includes(mode))return person(p,mode)
  if(mode.includes('-'))return artwork(mode,p)
  if(mode==='morph'){
    const q=.5-.5*cos(p*TAU)
    path(seq(144,i=>{const x=i*TAU/144
      return polar(69+q*20*cos(5*x),x+p)}),ink,3,key);return
  }
  return extra(mode,p,k)
}
function extra(mode,p,k){
  const a=p*TAU,q=ease(1.5*p)
  switch(mode){
    case 'cutaway':{
      grid(19)
      const rise=42*q
      isobox(-85,-62,-14,171,124,12,ink)
      isobox(-85,-62,0,170,12,61,key);isobox(-85,-51,0,12,107,61,key)
      isobox(-57,-35,0,91,68,35,alt);isobox(-46,-25,36,67,46,6,key)
      isobox(-85,-62,67+rise,170,124,9,key)
      line(73,-23-rise,122,-41-rise,ink);label('上盖',144,-41-rise,ink)
      line(26,42,156,30,ink);label('内壁',163,30,key)
      line(-63,78,-143,81,ink);label('底板',-159,81,ink)
      break
    }
    case 'city':case 'citylight':case 'street':
      dot(110,-77+52*p,39,alt)
      each(3,j=>each(11,i=>{
        const h=42+rand(i+j*57)*(124-j*18),x=i*56-263-65*j*p
        rect(x,90-h,49,h,2,[key+'85',key,ink][j])
        each(4,m=>each(6,l=>{if(l*16<h-20)rect(x+7+m*10,99-h+l*16,5,7,0,mode==='citylight'?alt:bg+'99')}))}))
      line(-240,101,240,101,ink,3)
      rect(-258+510*p,79,50,18,6,alt,ink,2);break
    case 'bulletin':case 'reel':
      rect(-175,-107,350,215,1,bg,ink,1)
      text(mode==='reel'?'山 海 晨 报':'城市简报',0,-81,24,ink,800,'center',280,'serif')
      line(-156,-60,156,-60,ink,2);text(plan.title,0,-37,20)
      landscape(-157,-16,155,103,p)
      each(10,i=>rect(13,-15+i*10,136-rand(i)*40,4,0,ink+'9c'))
      if(mode==='bulletin')rect(7,-17+floor(10*p)*10,143,10,0,alt+'70')
      else each(40,i=>rect(-209+i*10,-134,5,11,1,ink))
      break
    case 'tactics':
      rect(-181,-100,362,200,4,null,ink,2);line(0,-100,0,100,ink)
      dot(0,0,32,null,ink,1);each(2,i=>rect(i?125:-181,-47,56,94,0,null,ink,2))
      each(10,i=>{let x=-150+i*32+12*sin(a+i),y=sin(i*41+p)*76
        dot(x,y,10,i%2?key:alt);text(i+1,x,y,10,bg)})
      path([[-136,53],[-57,22],[84,-51],[144,-17]],ink+'6c',3)
      dot(-136+280*p,53-89*sin(p*2.4),6,ink);break
    case 'subway':case 'boardmap':
      grid()
      each(4,j=>{const points=[[-197,-67+j*41],[-84+j*17,-67+j*41],[-34+j*26,-18+j*41],[200,-18+j*41]]
        if(j===3)points.reverse()
        path(points,[ink,key,alt,key+'99'][j],7);points.forEach(([x,y])=>dot(x,y,5,bg,ink,2))
        const m=p*3,l=floor(m),[x,y]=points[l],[b,d]=points[l+1]
        dot(x+(b-x)*(m-l),y+(d-y)*(m-l),7,ink,bg,2)})
      break
    case 'radar':case 'scan':
      grid();each(4,i=>dot(0,0,27+i*25,null,key+'70',1.5))
      each(40,i=>line(0,0,...polar(102,a-i*.012),key+(i<12?'70':'24'),2))
      each(5,i=>dot(...polar(41+rand(i)*60,i*2.12),3+2*cos(a-i*2.12),alt));break
    case 'cloud':case 'flowline':case 'fireflies':case 'scope':
      each(mode==='scope'?1:mode==='flowline'?26:520,i=>{
        const angle=i*2.406+a, r=rand(i)*114
        if(mode==='scope')path(seq(500,j=>[130*sin(j*.115+a),92*cos(j*.077+a)]),key,1.7)
        else if(mode==='flowline')path(seq(96,j=>[j*5-240,9*i-108+21*sin(j*.072+a+.13*i)]),i%3?key:alt,1)
        else if(mode==='cloud')dot(cos(angle)*r,sin(angle)*r*.38-66*rand(i+8)+32,1.7,i%4?key:alt)
        else dot(rand(i)*500-250+18*sin(a+i),rand(i+4)*290-145+26*cos(a+i),.55+1.7*abs(sin(a+i)),i%3?key:alt)})
      break
    case 'camera':case 'xray':case 'thermal':case 'lab':
      if(mode==='camera')landscape(-185,-107,370,214,p)
      if(mode==='lab'){
        dot(0,0,113,ink,alt,3);each(39,i=>{let [x,y]=polar(rand(i)*95,i*2.48+.2*p)
          dot(x,y,5+rand(i+9)*6,key,alt,1);dot(x+1,y,3,ink)})}
      if(mode==='xray'){at(0,0,1.18,.2,()=>product('pack',p));g.globalAlpha=.75;dial(0,23,.46,p);g.globalAlpha=1}
      if(mode==='thermal'){each(6,i=>ball(60*(i-2.5),39*sin(i+a),36+13*sin(i+a),alt,key))}
      rect(-183+355*p,-119,6,236,1,alt+'af');rect(-185,-119,370,236,0,null,ink,1)
      each(20,i=>line(i*18-171,105,i*18-171,113,ink,1));break
    case 'lantern':case 'stained':case 'fan':
      each(12,i=>at(0,0,.83+.11*cos(a),i*TAU/12+p*.37,()=>{
        path([[0,0],[73,4],[127,29],[78,39]],ink,1.5,[alt,key,bg][i%3]);dot(79,20,11,ink)}))
      if(mode==='lantern')ball(0,0,38,alt,key)
      break
    case 'gears':
      for(const j of [-1,1])at(j*66,0,1,a*.4*j+(j<0?.14:0),()=>{
        path(seq(48,i=>polar(i%4<2?72:59,i*TAU/48)),ink,2,j>0?key:alt)
        dot(0,0,42,bg,ink,2);each(4,i=>line(0,0,...polar(50,i*TAU/4),ink,7));dot(0,0,13,key,ink,2)})
      break
    case 'teardown':
      each(4,i=>at(0,(i-1.5)*(19+35*q),1,-.22,()=>{
        g.scale(1,.36);rect(-107,-89,214,178,28,[ink,key,alt,bg][i],ink,3)
        each(6,j=>rect((j%3)*60-82,82*floor(j/3)-71,44,60,6,ink+'54'))
      }));break
    case 'ascii':
      each(15,j=>each(43,i=>text(' •:+#@'[floor(5.99*abs(sin(i*.16+j*.24+p*4)))],i*10-210,j*15-110,13,key,600)));break
    case 'split':
      each(2,i=>{let x=i*200-195;landscape(x,-81,190,162,p*(i+1));label('0'+(3-floor(3*p)),x+95,62,ink)})
      break
    default:throw Error('Unknown shot '+mode)
  }
}
