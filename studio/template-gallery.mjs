// The gallery and quick picker share the same local media and eligibility table.
// Never load third-party example URLs as a fallback for an unavailable quote.
export function adaptTemplateGallery(adapt, available) {
  adapt('FariStudioTemplatePreview',s=>s.replace('const videoState =',available+'const videoState =')
    // An upstream catalogue estimate cannot authorize spending a user's group quota.
    .replace(/<div v-if="credits">[\s\S]*?<\/div>/,`<div v-if="credits">
                <dt>{{ words('制作费用','Production cost','Custo da produção') }}</dt>
                <dd>{{ words('需重新询价','Request a new quote','Solicite uma cotação') }}</dd>
              </div>`)
    .replace(/<p>\{\{ motionInfo\.referenceOnly[\s\S]*?<\/p>/,`<p>{{ motionInfo.engine === 'model'
              ? words('先打开可编辑的对话草稿。发送后按分组计费，制作另需确认。','Opens a draft. Group rates apply when you send. Production requires separate approval.','Abre um rascunho. O envio é pago. A produção requer confirmação.')
              : words('先创建工程。渲染前需准备素材、字体和音轨。','Create a project first. Prepare assets, fonts and audio before rendering.','Prepare os materiais, fontes e áudio antes de renderizar.') }}</p>`)
    .replace('{{ copy.remixHint }}',`{{ words('可先保存工程。缺少素材或配音时保留进度，补齐后再渲染。','Save your project and resume rendering after adding missing assets or narration.','Salve o projeto e adicione os materiais ou a narração antes de renderizar.') }}`)
    .replace('const mirrored = template ? inspirationMediaFor(template).video', 'if (template?.showcase && !bundledExamples.has(template.showcase.file)) return [];\n  const mirrored = template ? inspirationMediaFor(template).video')
    .replace('<h2>{{ title }}</h2>',`<h2>{{ title }}</h2>
          <p v-if="showcaseInfo && !bundledExamples.has(showcaseInfo.file)" role="status" class="cb-poster">
            {{ words('本地版仅展示封面，未包含示例视频。','This local build includes the cover only.','A versão local inclui apenas a capa.') }}
          </p>`))
  adapt('FariStudioTemplatePreview',s=>s
    .replace('<script setup lang="ts">',`<script setup lang="ts">
import CBTemplatePolicy from './CBTemplatePolicy.vue'
import CBLocalSample from './CBLocalSample.vue'
import {templateKey, templateRules, previews} from './CBTemplateIndex'
const cbOpen=ref(false)
const cbFallback=ref(false)
const cbId=computed(()=>templateKey(item.value))
const cbView=computed<import('./CBTemplateIndex').Preview | undefined>(()=>cbOpen.value && cbId.value ? previews[cbId.value] ?? {} : undefined)
const cbPreviewKind=computed(()=>cbView.value?.shortSrc ? cbFallback.value ? 'fallback' : 'full' : cbView.value?.silent ? 'short' : undefined)
const cbRule=computed(()=>templateRules[cbId.value])
`)
    .replace('  item.value = template;', '  item.value = template; cbFallback.value=false; cbOpen.value = true;')
    .replace('function close() {','function close() { cbOpen.value = false;')
    .replace('  return inspirationMediaFor(template).poster ??', `  const key = templateKey(template);
  if (key) return previews[key]?.poster;
  return inspirationMediaFor(template).poster ??`)
    .replace('  loadVideo(template.driving_video_url);','  if(!cbView.value)loadVideo(template.driving_video_url);')
    .replace('const motionDetailsOnly = computed(() => !!motionInfo.value','const motionDetailsOnly = computed(() => !cbView.value && !!motionInfo.value')
    .replace('<div v-show="!motionDetailsOnly" class="previewMedia">',`<div v-if="cbView" class="cb-native-media" :data-current-template="cbId" :data-preview-kind="cbPreviewKind">
        <div v-if="cbView.artwork" class="cb-artwork" role="img" :aria-label="title">
          <FariStudioMotionArtwork :key="cbId" :preview="motionInfo?.preview" :template-id="motionInfo?.id" active />
        </div>
        <template v-else-if="cbView.src">
          <CBLocalSample :key="cbId + (cbFallback ? '-short' : '')" :src="cbFallback && cbView.shortSrc || cbView.src"
            :label="title" :captions="cbView.captions" :silent="cbView.silent" :poster="cbView.silent ? cbView.poster : undefined"
            :auto-play="!!cbView.shortSrc" @media-failed="cbPreviewKind==='full' && (cbFallback=true)" />
          <span v-if="cbPreviewKind==='full'" class="cb-media-label">{{words('原版完整示例 · 无声','Original full preview · Silent','Exemplo original completo · Sem som')}}</span>
          <span v-else-if="cbPreviewKind==='fallback'" class="cb-media-label" role="status">{{words('正片暂不可用 · 原版无声短预览','Full preview unavailable · Original silent preview','Exemplo completo indisponível · Prévia original sem som')}}</span>
          <span v-else class="cb-media-label">{{cbView.silent ? words('原版无声短预览','Original silent preview','Prévia original sem som') : cbView.captions ? words('本地短样片 · 中文配音和字幕','Local sample · Chinese audio and captions','Amostra local') : words('原版示例 · 仅供参考','Original example · For reference only','Exemplo original')}}</span>
        </template>
        <template v-else-if="cbView.poster">
          <img :src="cbView.poster" :alt="title" />
          <span class="cb-media-label">{{words('原版封面 · 暂无本地视频','Original cover · No local video','Capa original')}}</span>
        </template>
        <div v-else class="cb-no-video"><b>{{cbRule?.code}}</b><h3>{{title}}</h3><span>{{words('暂无本地示例视频','No local preview clip','Sem prévia local')}}</span></div>
      </div>
      <div v-else-if="!cbId" v-show="!motionDetailsOnly" class="previewMedia">`)
    .replace('<p v-else class="previewDescription">{{ motionDescription }}</p>',`<p v-else class="previewDescription">{{ motionDescription }}</p>
            <CBTemplatePolicy v-if="cbRule" :template-id="cbId"/>`)
    .replace('class="previewPanel">','class="previewPanel" :data-cb-template="cbId || undefined">')
    .replace('class="remixTemplate" data-motion-remix','class="remixTemplate" data-motion-remix :data-cb-step="cbRule?.step"')
    .replace('{{ motionInfo.referenceOnly ? words(',`{{ cbRule ? words('打开草稿','Open draft','Abrir rascunho') : motionInfo.referenceOnly ? words(`))
  // The upstream gallery immediately sends its suggested prompt. Keep
  // the selected model template as an editable chat draft until Send.
  adapt('../../pages/home/pages/home/index',s=>s
    .replace('<script setup lang="ts">',`<script setup lang="ts">
import {templateRules as cbTemplateRules} from '@/components/fariStudio/CBTemplateIndex'`)
    .replace('else emit("create", draft);',`else if(template?.id && Object.hasOwn(cbTemplateRules,template.id))emit("create-mode","chat",draft);
  else emit("create", draft);`))
  adapt('FariStudioHomeTemplates',s=>s
    .replace('<script setup lang="ts">',`<script setup lang="ts">
import {templateKey, previews} from './CBTemplateIndex'
import CBTemplateCard from './CBTemplateCard.vue'`)
    .replaceAll('<FariStudioMotionArtwork v-if="template.motion?.preview?.sheet || template.motion?.preview?.filmstrip"',`<CBTemplateCard v-if="templateKey(template) && !previews[templateKey(template)]?.reference" :media="previews[templateKey(template)] ?? {}" :active="active" :name="catalogName(template.name, template.localized_names)"/>
              <FariStudioMotionArtwork v-else-if="template.motion?.preview?.sheet || template.motion?.preview?.filmstrip"`))
}
