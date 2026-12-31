// The unmodified shell also prefetches the first catalog page before Vue mounts.
export function adaptOnlineTemplates(adapt){
  adapt('studioCatalog.ts',src=>src.replaceAll('/api/v1/templates','/chat/remix/api/templates'))
  adapt('studioGalleryMedia.ts',src=>src.replace('if (!key || !inspirationManifest?.items)', 'if (!key || key.startsWith("showcase:") || !inspirationManifest?.items)')
    // Both local posters and silent previews are already in their final form.
    .replace(/export function loadGalleryManifest\(\) \{[\s\S]*?\n\}/, 'export function loadGalleryManifest() { galleryManifest.value ??= {}; }')
    .replace(/export function preconnectGalleryOrigins\(\) \{[\s\S]*?\n\}/, 'export function preconnectGalleryOrigins() {}'))
  adapt('FariStudioTemplatePreview',src=>src
    .replaceAll('/create/${item.value.id}?','/chat/remix/create/${item.value.id}?lang=${encodeURIComponent(locale.value)}&')
    .replace('/studio/remix/','/chat/remix/frame/')
    .replace('currentUser.value?.role === "user"','!!currentUser.value?.id')
    .replace('上传所需照片，即可套用此模板生成同款视频。','进入编辑器查看适配条件和本组报价。制作无声竖屏视频需分三步确认。')
    .replace('Upload the required photos to create a video with this template.','Check eligibility and group pricing in the editor. Confirm each of three steps for a silent portrait video.')
    .replace('Envie as fotos necessárias para criar um vídeo com este modelo.','Veja no editor as condições e os preços do grupo. Confirme cada uma das três etapas para criar um vídeo vertical sem som.'))
  adapt('FariStudioHomeTemplates',src=>src.replace('<button v-for="item in visibleCategories"',
    `<button type="button" data-cb-online @click="openOnline">{{ words('在线同款 ↗','Photo templates ↗','Modelos online ↗') }}</button>
        <button v-for="item in visibleCategories"`).replace('<script setup lang="ts">',`<script setup lang="ts">
function openOnline(){
 const origin=document.documentElement.dataset.fariWebOrigin
 if(origin)window.open(origin+'/chat/remix/templates?lang='+encodeURIComponent(locale.value),'_blank','noopener')
}`))
  adapt('FariStudioTemplateHistory',src=>src.replace('<footer class="viewerFooter">',`<footer class="viewerFooter">
          <a class="viewerAction" :href="cbWorks" target="_blank" rel="noopener noreferrer">{{words('管理与分享','Manage & share','Gerenciar')}}</a>`)
    .replace('<div class="historyControls">',`<div class="historyControls">
        <a class="viewerAction" :href="cbWorks" target="_blank" rel="noopener noreferrer">{{words('管理与分享','Manage & share','Gerenciar')}}</a>`)
    .replace('import { catalogMedia, catalogName }','import { catalogMedia, catalogName, catalogOrigin }')
    .replace('type TemplateTask =',`const cbWorks=computed(()=>catalogOrigin+'/chat/remix/history?lang='+encodeURIComponent(locale.value))
type TemplateTask =`).replace('farivideo-${selected.id}','cheapbuddy-${selected.id}'))
}
