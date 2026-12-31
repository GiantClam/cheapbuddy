<script setup lang="ts">
import {ref, onBeforeUnmount} from 'vue'
import {IconPlayerPlay, IconPlayerPause, IconMaximize, IconVolume, IconVolumeOff, IconSubtitles} from '@tabler/icons-vue'
import {words} from './studio'

const props=defineProps<{src:string, label:string, captions?:string, silent?:boolean, poster?:string, autoPlay?:boolean}>()
const emit=defineEmits<{ (event:'media-failed'):void }>()
const video=ref<HTMLVideoElement>()
const panel=ref<HTMLElement>()
const expanded=ref(false)
const playing=ref(false), muted=ref(false), showCaptions=ref(true), failed=ref(false)
const length=ref(0), current=ref(0), line=ref('')
function clock(seconds:number) {
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}
function update() {
  const v=video.value
  if(!v)return
  length.value=Number.isFinite(v.duration)?v.duration:0
  current.value=v.currentTime
  playing.value=!v.paused&&!v.ended
  muted.value=v.muted
  const track=v.textTracks[0]
  if(track){
    if(track.mode==='showing'&&!v.controls)track.mode='hidden'
    line.value=Array.from(track.activeCues??[]).map(cue=>(cue as VTTCue).text).join(' ')
  }
}
async function toggle(){
  const v=video.value
  if(!v)return
  if(!v.paused){v.pause();return}
  try{
    if(v.error)v.load()
    failed.value=false
    await v.play()
  }catch{if(video.value)failed.value=true}
}
function seek(event:Event){
  if(video.value)video.value.currentTime=(event.target as HTMLInputElement).valueAsNumber
}
async function fullscreen(){
  if(expanded.value){expanded.value=false;return}
  if(document.fullscreenElement)return document.exitFullscreen()
  if(document.fullscreenEnabled&&panel.value?.requestFullscreen){
    try{await panel.value.requestFullscreen();return}catch{}
  }
  // Embedded Studio may be denied browser fullscreen. Expand in its own
  // viewport instead so the user always retains one set of controls.
  expanded.value=true
}
function mediaError(event:Event){
  if(!video.value?.hasAttribute('src')||event.currentTarget!==video.value)return
  failed.value=true
  emit('media-failed')
}
onBeforeUnmount(()=>{
  const v=video.value
  v?.pause()
  if(v&&props.autoPlay){
    v.removeAttribute('src')
    v.load()
  }
})
</script>
<template>
  <div ref="panel" class="cb-watch" :class="{expanded}">
    <video ref="video" :poster="poster" :muted="silent || undefined" :src="src" :aria-label="label" :preload="autoPlay?'auto':'metadata'" :autoplay="autoPlay && silent" playsinline
      @click="toggle" @play="update" @pause="update" @ended="update" @timeupdate="update"
      @seeked="update" @loadedmetadata="update" @volumechange="update" @error="mediaError">
      <track v-if="captions" kind="captions" srclang="zh" label="中文" :src="captions" default @load="update" @cuechange="update"/>
    </video>
    <p v-if="failed" role="status">{{words('播放失败，点击播放重试。','Playback failed. Press play to retry.','Falha na reprodução. Tente novamente.')}}</p>
    <p v-if="captions && showCaptions" class="cb-cues" lang="zh">{{line}}</p>
    <div class="cb-time">
      <span>{{clock(current)}}</span>
      <input type="range" :aria-label="words('播放进度','Playback position','Posição')" min="0" :max="length" step="0.01" :value="current" :aria-valuetext="clock(current)" @input="seek" />
      <span>{{clock(length)}}</span>
    </div>
    <div class="cb-bar">
      <button type="button" @click="toggle" :aria-label="playing?words('暂停','Pause','Pausar'):words('播放','Play','Reproduzir')">
        <component :is="playing?IconPlayerPause:IconPlayerPlay" :size="19" />
      </button>
      <button v-if="!silent" type="button" @click="video && (video.muted=!video.muted)" :aria-label="muted?words('取消静音','Unmute','Ativar som'):words('静音','Mute','Silenciar')">
        <component :is="muted?IconVolumeOff:IconVolume" :size="19"/>
      </button>
      <button v-if="captions" type="button" @click="showCaptions=!showCaptions" :aria-pressed="showCaptions" :aria-label="words('中文字幕','Chinese captions','Legendas em chinês')"><IconSubtitles :size="19"/></button>
      <button type="button" @click="fullscreen" :aria-label="words('切换全屏','Toggle fullscreen','Tela cheia')"><IconMaximize :size="19"/></button>
    </div>
  </div>
</template>
<style scoped>
.cb-watch{margin:14px 0;color:#e4f2f8;background:#061421;border-radius:10px;overflow:hidden}
.cb-watch:is(:fullscreen,.expanded){display:flex;flex-direction:column;justify-content:center;margin:0;border-radius:0}
.cb-watch.expanded{height:100%;min-height:0}
.cb-watch:is(:fullscreen,.expanded) video{height:0;flex:1;max-height:none;min-height:0}
dialog:is(.cb-clip,.studioTemplatePreview) .cb-watch video{object-fit:contain;display:block;margin:0;max-height:min(52dvh,510px);cursor:pointer}
dialog:is(.cb-clip,.studioTemplatePreview) .cb-watch:is(:fullscreen,.expanded) video{max-height:none}
dialog:is(.cb-clip,.studioTemplatePreview) .cb-watch .cb-cues{margin:0;padding:8px 12px;min-height:2.6em;text-align:center;color:#eff5fb;white-space:normal;overflow-wrap:anywhere}
.cb-time,.cb-bar{display:flex;align-items:center;gap:10px;padding:0 12px;font:13px/1.5 ui-monospace,monospace}
.cb-time input{flex:1;min-width:0;height:32px;accent-color:#50e3a4;cursor:pointer}
.cb-bar{padding:2px 10px 10px}
dialog:is(.cb-clip,.studioTemplatePreview) .cb-bar button{height:40px;min-width:42px;display:grid;place-items:center;color:#d8e8f5;cursor:pointer;background:transparent;border-color:transparent}
dialog:is(.cb-clip,.studioTemplatePreview) .cb-bar button:hover,dialog:is(.cb-clip,.studioTemplatePreview) .cb-bar button[aria-pressed=true]{color:#5bf1b9;background:#103d36}
.cb-bar button:last-child{margin-left:auto}
.cb-watch :focus-visible{outline:2px solid #87caff}
@media(max-width:560px){dialog:is(.cb-clip,.studioTemplatePreview) .cb-watch video{max-height:43dvh}}
</style>
