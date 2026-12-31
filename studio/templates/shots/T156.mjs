// Blue pencil construction, cel ink and flexible curved limbs on a moving ground.
function drawStudy(t){
  const ink='#222120',grey='#b0aaa3',lead='#77a7bd'
  rect(-240,-135,480,270,0,'#f4f1e8')
  const shift=ease((t-.48)*2),swing=sin(t*TAU*4)
  line(-240,87,240,87,ink,2)
  each(20,i=>line(i*35-260-shift*108,98,i*35-249-shift*108,98,'#a6a19b',1.3))
  at(-92+182*shift,3*abs(swing),1,0,()=>{
    function draw(c,colour,offset){
      at(offset,offset,1,0,()=>{
        oval(0,-5,30,37,colour?grey:null,c,3)
        dot(0,-56,34,colour?'#d7d1c9':null,c,3)
        if(!colour){line(-38,-56,38,-56,c);line(0,-95,0,34,c)}
        else{
          for(let j of [-1,1])oval(j*10,-60,4,10,c)
          g.beginPath();g.arc(0,-53,14,0,Math.PI);paint(null,c,2)
        }
        for(let j of [-1,1]){
          const a=sin(t*TAU*3+j),x=j*(48+31*a),y=-43+33*swing
          g.beginPath();g.moveTo(j*26,-7);g.bezierCurveTo(j*69,10,j*54,-55,x,y);paint(null,c,colour?6:2)
          dot(x,y,8,colour?grey:null,c,2)
          const foot=j*(19+23*swing),fy=81-max(0,-j*cos(t*TAU*4))*14
          g.beginPath();g.moveTo(j*13,25);g.quadraticCurveTo(foot+12,50,foot,fy);paint(null,c,colour?6:2)
          oval(foot+6,fy,13,5,colour?ink:null,c,2)
        }
      })
    }
    draw(lead,false,2)
    g.save();rect(-122,-108,243*ease((t-.15)*3),209,0,null);g.clip();draw(ink,true,0);g.restore()
  })
}
