// A persimmon motif breaks out of its printed poster and crosses into its neighbors.
function drawStudy(t){
  const paper='#fbf0da',green='#315742',umber='#592f1f'
  rect(-240,-135,480,270,0,grad(-240,-30,240,30,'#cebc9c','#f1e3c9','#fff2d6'))
  const pull=ease((t-.19)*3.2),flow=ease((t-.55)*2.7)
  at(0,0,1-.68*pull,0,()=>{
    for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++){
      if((i!==0||j!==0)&&pull<.1)continue
      const x=i*200,y=j*255
      if(abs(x)>240/(1-.68*pull)+88||abs(y)>135/(1-.68*pull)+117)continue
      rect(x-75+7*sin(t*4),y-102,164,224,0,'#66492e3d')
      rect(x-82,y-112,164,224,0,paper)
      text('秋日果实',x,y-81,16,umber,520,'center',120,'serif')
      each(3,k=>dot(x+(k-1)*15,y+83,4,[green,umber,'#e7832e'][k]))
      for(const s of [-1,1])at(x+6*s,y-42,1,s*.4,()=>oval(0,0,14,5,green))
    }
    for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++){
      if(pull<.1&&(i!==0||j!==0))continue
      const seed=41*i+31*j
      each(228,k=>{
        const a=2.39996*k+seed*.25,r=3.6*sqrt(k)
        const moving=(k+seed)%4===0&&i<2
        const shift=moving?200*flow:0
        dot(i*200+cos(a)*r+shift,j*255+sin(a)*r*.88+6+(moving?sin(flow*Math.PI)*43:0),
          2.4+rand(k+seed)*2.2,rand(k+seed+8)>.74?'#c63a16':'#f18a2e')
      })
    }
  })
}
