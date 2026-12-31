// Browser side of the native node check. The test host provides only its bounded
// virtual workspace and the private worker socket. The browser does its own drawing.
import {createBrowserFfmpeg} from '../../.local/runtime/packages/ffmpeg/src/browser'
import {runImageTool} from '../../.local/runtime/packages/nodes/imageNode/src/imageTools'
import {runVideoTool} from '../../.local/runtime/packages/nodes/videoNode/src/videoTools'
import {runAudioSourceTool} from '../../.local/runtime/packages/nodes/videoNode/src/videoSound'
import {audioEffects,renderAudioEffect} from '../../.local/runtime/packages/nodes/audioNode/src/audioEffects'
import {processAudio,splitAudio} from '../../.local/runtime/packages/nodes/audioNode/src/audioProcessing'
const api=async(method,path,body?)=>{
  const r=await fetch('/files?key='+encodeURIComponent(path),{method,body})
  if(!r.ok)throw Error('Workspace access rejected')
  return r
}
const workspace={read:async path=>(await api('GET',path)).arrayBuffer(),write:(path,body)=>api('PUT',path,body),
  remove:path=>api('DELETE',path),mkdir:async()=>{}}
window.runNode=async({key,id,bad=false,deadline=18000})=>{
  const signal=AbortSignal.timeout(deadline)
  const image=key<=2,audio=key>=37
  const source=bad?'assets/missing.'+(image?'png':audio?'wav':'mp4'):image?'assets/red.png':audio?'assets/a.wav':'assets/v.mp4'
  const attach=([3,21,25].includes(key)?'v2.mp4':[2,12,19,24].includes(key)?'blue.png':[22,36].includes(key)?'text.srt':[27,40,43,50].includes(key)?'b.wav':null)
  const directory='assets/m'+key
  const ffmpeg=await createBrowserFfmpeg('media-check',signal)
  const context={ffmpeg:async()=>ffmpeg,workspace,source:{url:source,mimeType:image?'image/png':audio?'audio/wav':'video/mp4'},
    values:{ratio:key===18?'1/1':'auto',seconds:1,start:0.5,end:1.5,cuts:'[1,2]',text:'Act 1',referenceTime:.25,sourceA:0,targetA:.1},
    outputDirectory:directory,attachments:attach?['assets/'+attach]:[],signal}
  if(image)return runImageTool(id,context)
  if(!audio)return runVideoTool(id,context)
  if(key===54)return runAudioSourceTool(id,context)
  if(id==='audioSplit')return splitAudio(ffmpeg,context)
  const target=directory+'/audio.wav'
  if(id==='audioClip'||id==='audioSpeed')await processAudio(ffmpeg,source,id==='audioClip'
    ?{action:id,outputPath:target,segments:[{start:.5,end:2}]}:{action:id,outputPath:target,speed:1.4},signal)
  else await renderAudioEffect(ffmpeg,{tool:audioEffects.find(t=>t.id===id),source,target,signal,values:id==='replaceDialogue'?{start:0,end:3}:{},attachments:context.attachments})
  return [{path:target,mimeType:'audio/wav'}]
}
