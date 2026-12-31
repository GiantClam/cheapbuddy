import {readFileSync,copyFileSync,existsSync,readdirSync} from 'node:fs'
import {stageReferences} from './gallery-references.mjs'
import {requirements} from './model-requirements.mjs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

// Only a local QA build opts into generic examples. No customer project or
// original marketing assets are used. Model-only entries have no sample.
export function stageSamples(root,adapt,enabled,writeIndex,references=false,replay=false) {
  const index={},files=[],needs=requirements(root),previews={}
  const source=JSON.parse(readFileSync(join(root,'studio/fari/services/web/toonflow/deploy/motion/previews.json'),'utf8'))
  const local=path=>typeof path==='string'&&/^\/assets\/fari-(?:skills|showcase|anatomy)\/[a-z0-9-]+\.(mp4|webp)$/.test(path)
    &&existsSync(join(root,'.local/runtime/apps/web/public',path))?path:undefined
  const base=join(root,'test-results/studio')
  const rows=enabled?JSON.parse(readFileSync(join(base,'template-stage.json'),'utf8')):
    Object.keys(needs).map(id=>({code:needs[id].code,id,engine:'model',prepared:true}))
  if(rows.length!==(enabled?578:34))throw new Error('Template catalog missing')
  for(const {code,id,engine,prepared} of rows){
    if(!prepared||!/^T\d{3}$/.test(code)||!/^(motion|opuscar)\.[\w.-]+$/.test(id)||Object.hasOwn(index,id))
      throw Error('Invalid sample index '+code)
    const original=source[id.slice(7)]
    const src=local(original?.video),poster=local(original?.poster)
    if(engine==='model'){
      if(enabled)previews[id]={src,poster}
      if(!Object.hasOwn(needs,id))throw Error('Missing model requirements '+code)
      index[id]=null
      continue
    }
    const dir=replay?join(root,'.local/film-replay',code):join(base,'films',code)
    const film=JSON.parse(readFileSync(join(dir,'film.json'),'utf8'))
    if(film.id!==id||film.code!==code||film.engine!=='code'||!film.speechPeak||
      !['audio','video','subtitle'].every(kind=>film.streams.some(s=>s.codec_type===kind)))throw Error('Invalid tracks for '+code)
    const sample='cb-clip-'+code+'-'+film.sha256.slice(0,16)+'-'+film.captionsSHA256.slice(0,10)
    for(const [name,hash,ext] of [['film.mp4',film.sha256,'mp4'],['captions.vtt',film.captionsSHA256,'vtt']]){
      const path=join(dir,name)
      if(createHash('sha256').update(readFileSync(path)).digest('hex')!==hash)throw Error('Stale sample '+code)
      files.push([path,sample+'.'+ext])
    }
    const cover=join(dir,'0.jpg')
    const coverName='cb-poster-'+code+'-'+createHash('sha256').update(readFileSync(cover)).digest('hex').slice(0,16)+'.jpg'
    files.push([cover,coverName])
    index[id]='/assets/'+sample
    previews[id]={poster:poster||'/assets/'+coverName,src:src||index[id]+'.mp4',captions:src?undefined:index[id]+'.vtt'}
  }
  // Only expose files that actually ship in this build. A normal checkout
  // may have posters without the optional videos or QA reference assets.
  if(!enabled){
    for(const [slug,entry] of Object.entries(source)){
      const poster=local(entry?.poster),src=local(entry?.video)
      if(poster||src)previews['motion.'+slug]={poster,src}
    }
    const folder='/fari/opuscar/styles'
    const dir=join(root,'.local/runtime/apps/web/public',folder)
    if(existsSync(dir))for(const file of readdirSync(dir,{withFileTypes:true})){
      if(!file.isFile()||!/^[a-z0-9-]+\.jpg$/.test(file.name))continue
      previews['opuscar.'+file.name.slice(0,-4)]={poster:folder+'/'+file.name}
    }
  }
  if(references){
    const resolved=stageReferences(root,previews,files,source,local)
    adapt('studioGalleryMedia.ts',s=>s.replace('  const entry = Object.hasOwn(inspirationManifest.items, key)',
      `  if(Object.hasOwn(localReferences,key))return localReferences[key];
  const entry = Object.hasOwn(inspirationManifest.items, key)`)+
      `\nconst localReferences:Record<string,InspirationMediaAssets>=${JSON.stringify(resolved)}\n`)
  }
  writeIndex(`import type {CatalogTemplate} from './studioCatalog'
export type Preview={reference?:boolean,silent?:boolean,artwork?:string,src?:string,shortSrc?:string,poster?:string,captions?:string}
export const previews:Record<string,Preview>=${JSON.stringify(previews)}
export const templateRules:Record<string,{step:string,code:string,zh:string,en:string,original:string|null,reference:string,models:string[],minSeconds:number|null,maxSeconds:number|null,reason:string}>=${JSON.stringify(needs)}
export const templateKey=(item?:CatalogTemplate)=>item?.showcase?'':item?.motion?'motion.'+item.motion.id:item?.opuscar?'opuscar.'+item.opuscar.slug:''
`)
  // One dialog per picker. Do not fetch the film until the user opens it.
  adapt('FariStudioChatTools',s=>s
    .replace('import { computed,',`import CBLocalSample from './CBLocalSample.vue'
import CBTemplatePolicy from './CBTemplatePolicy.vue'
import {templateRules as cbNeeds} from './CBTemplateIndex'
import { computed,`)
    .replace('const trigger = ref','const cbClips:Record<string,string|null>='+JSON.stringify(index)+`
const clipDialog=ref<HTMLDialogElement>()
const clipTarget=ref<{label:string,id:string}>()
function previewClip(item:{label:string,id:string}){
  clipTarget.value={label:item.label,id:item.id}
  clipDialog.value?.showModal()
}
const trigger = ref`)
    .replace("<slot v-if=\"item.kind === 'personal'\"",`<button v-if="item.kind==='template' && Object.hasOwn(cbClips,item.id)" type="button" class="cb-sample-open"
            :data-template="item.id" @click.stop="previewClip(item)" aria-haspopup="dialog"
            :aria-label="item.label+' · '+(cbClips[item.id]?words('预览样片','Preview sample','Prévia'):words('查看要求','Requirements','Requisitos'))">
            {{cbClips[item.id]?words('试播','Preview','Prévia'):words('要求','Requirements','Requisitos')}}
          </button>
          <slot v-if="item.kind === 'personal'"`)
    .replace('</section>',`<dialog ref="clipDialog" class="cb-clip" :aria-label="clipTarget?.label" @close="clipTarget=undefined" @keydown.esc.stop>
        <template v-if="clipTarget">
          <div class="cb-clip-head">
            <strong>{{clipTarget.label}}</strong>
            <button type="button" autofocus @click.stop="clipDialog?.close()">{{words('关闭','Close','Fechar')}}</button>
          </div>
          <template v-if="cbClips[clipTarget.id]">
            <CBLocalSample :key="clipTarget.id" :src="cbClips[clipTarget.id]+'.mp4'" :label="clipTarget.label" :captions="cbClips[clipTarget.id]+'.vtt'" />
            <footer><span>{{words('本地短样片 · 中文旁白与字幕','Local sample · Chinese narration and captions','Amostra local · Narração e legendas em chinês')}}</span>
              <a :href="cbClips[clipTarget.id]+'.mp4'" :download="clipTarget.id+'.mp4'">{{words('下载样片','Download sample','Baixar amostra')}}</a></footer>
          </template>
          <template v-else>
            <CBTemplatePolicy :template-id="clipTarget.id" />
            <template v-if="cbNeeds[clipTarget.id].original">
              <small>{{words('原版示例 · 仅供参考','Original example · For reference only','Exemplo original · Referência')}}</small>
              <CBLocalSample :key="clipTarget.id" :src="cbNeeds[clipTarget.id].original!" :label="clipTarget.label" />
            </template>
          </template>
        </template>
      </dialog></section>`))
  return dest=>{
    for(const [path,file] of files)copyFileSync(path,join(dest,'assets',file))
  }
}
