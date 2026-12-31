async ({kind,seconds,selector='dialog.studioTemplatePreview[open] .motionArtwork',gif64})=>{
  // Pin the original Vue artwork for a screenshot. The CSS remains the source of
  // truth for cell coordinates, scaling and the eight-step strip animation.
  const until=async (read)=>{
    const deadline=performance.now()+5000
    while(performance.now()<deadline){
      const val=read()
      if(val)return val
      await new Promise(requestAnimationFrame)
    }
    throw Error('Artwork not visible: '+selector+' '+kind)
  }
  const tile=await until(()=>document.querySelector(selector))
  const name={static:'.styleSheet',drawing:'.drawing',filmstrip:'.filmstrip'}[kind]
  if(!name||!Number.isFinite(seconds)||seconds<0)throw Error('Bad frame request')
  const layer=await until(()=>tile.querySelector(name))
  if(!layer.offsetWidth||!layer.offsetHeight)throw Error('Artwork has no visible layout')
  const style=getComputedStyle(layer)
  const source=layer.dataset.qaArtSource||style.backgroundImage.match(/^url\("(.*)"\)$/)?.[1]
  if(!source)throw Error('No source image')
  const load=async src=>{const im=new Image();im.src=src;await im.decode();return im}
  const img=await load(source)
  const size=[img.naturalWidth,img.naturalHeight]
  let index=null
  if(kind==='filmstrip'){
    const anim=await until(()=>layer.getAnimations().find(a=>a.animationName?.startsWith('officialFrames')))
    anim.pause()
    await anim.ready
    anim.currentTime=seconds*1000
    const frames=Number(style.getPropertyValue('--frame-count'))
    const duration=anim.effect.getTiming().duration
    index=Math.floor((1000*seconds%duration)*frames/duration)
    if(frames!==8||duration!==4000||Math.abs(parseFloat(style.backgroundPositionX)-index*100/(frames-1))>.003)
      throw Error('Unexpected filmstrip clock or cell')
  }else if(kind==='drawing'){
    // The upstream GIF has 140 100ms frames. HTMLImageElement cannot seek. Pin
    // exactly one decoded frame without changing cropping or modifying pixels.
    if(!window.ImageDecoder)throw Error('WebCodecs unavailable')
    index=Math.floor(seconds*10+1e-7)%140
    const bytes=gif64 ? Uint8Array.from(atob(gif64),c=>c.charCodeAt(0)) :
      new Uint8Array(await (await fetch(source,{credentials:'omit'})).arrayBuffer())
    const decoder=new ImageDecoder({data:bytes,type:'image/gif'})
    await decoder.tracks.ready
    await decoder.completed
    if(decoder.tracks.selectedTrack.frameCount!==140)throw Error('GIF length differs')
    const {image,complete}=await decoder.decode({frameIndex:index})
    try{
      if(!complete||image.timestamp!==index*100000||image.duration!==100000)throw Error('Unexpected GIF frame clock')
      const canvas=document.createElement('canvas')
      canvas.width=image.displayWidth;canvas.height=image.displayHeight
      canvas.getContext('2d').drawImage(image,0,0)
      const frame=canvas.toDataURL('image/png')
      await load(frame)
      layer.dataset.qaArtSource=source
      layer.style.backgroundImage='url("'+frame+'")'
      if(!style.backgroundImage.includes('data:image/png'))throw Error('Could not pin GIF')
    }finally{image.close();decoder.close()}
  }
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  return {kind,seconds,index,size,position:style.backgroundPosition,backgroundSize:style.backgroundSize,source}
}
