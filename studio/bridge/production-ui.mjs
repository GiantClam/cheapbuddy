import {nativeCatalog} from './native-catalog.mjs'
import {quickCategory} from '../fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'

// The original labels are static display data only. They are never merged
// into the user's executable group catalog, picker or pricing requests.
const unavailable={}
for(const row of await nativeCatalog()){
  for(const intent of row.intents){
    const group=quickCategory(row.type)+'/'+intent
    ;(unavailable[group]??=[]).push([row.label,row.upstreamModelId])
  }
}
// Exact bridge codes only. A missing prerequisite can be corrected in the
// form. An inactive template or a lost conversation needs the original draft.
const quoteIssues={
  TEMPLATE_STEP_DISABLED:['blocked','此模板的制作条件尚未满足。请保留草稿和素材，查看模板要求。','Production is disabled for this template. Keep the draft and assets and review its requirements.','A produção deste modelo está desativada. Guarde o rascunho e veja os requisitos.'],
  TEMPLATE_UNKNOWN:['blocked','未找到此模板，请从模板目录重新选择。','Template unavailable. Select it again from the gallery.','Modelo indisponível. Selecione-o novamente na galeria.'],
  TEMPLATE_CONTEXT_REQUIRED:['blocked','请返回原项目的对话，从对应模板继续制作。','Return to the original project conversation and continue from its template.','Volte à conversa do projeto original para continuar com o modelo.'],
  TEMPLATE_CONTEXT_CHANGED:['blocked','当前对话的模板或技能已变更。请返回原对话核对。','The active template or skill has changed. Check the original conversation.','O modelo ou a habilidade mudou. Confira a conversa original.'],
  TEMPLATE_MODEL_UNAVAILABLE:['settings','此模型不支持当前模板步骤，请按模板要求选择模型。','Choose a supported model for this template step.','Escolha um modelo compatível com esta etapa.'],
  TEMPLATE_FORMAT_UNAVAILABLE:['settings','请按模板要求调整画幅、分辨率、时长或张数。','Check the aspect ratio, resolution, duration or image count against the template requirements.','Ajuste a proporção, resolução, duração ou quantidade de imagens.'],
  TEMPLATE_OPENING_FRAME_REQUIRED:['settings','请切换到首帧图生视频并上传开场画面。','Choose image-to-video and upload the opening frame.','Escolha imagem para vídeo e envie o primeiro quadro.'],
  TEMPLATE_STYLE_REFERENCE_REQUIRED:['settings','请切换到参考素材模式，把图片用作风格参考。首帧无法替代风格参考图。','Choose reference mode and attach a style reference image. An opening frame cannot replace it.','Escolha o modo de referências e envie uma imagem de estilo. O primeiro quadro não serve como referência.'],
  TEMPLATE_REFERENCE_REQUIRED:['settings','请按模板要求绑定已获准使用的参考图或商品原图。','Attach a licensed reference image or the original product image required by this template.','Anexe a referência autorizada ou a foto original do produto.'],
  IMAGE_EDIT_NOT_AUTHORIZED:['settings','当前分组未授权此模型使用这些参考图，请核对编辑权限和图片数量。','Check image editing access and the number of references allowed for this model in your group.','Confira a permissão de edição e o número de referências permitido.'],
  MEDIA_MODEL_UNAVAILABLE:['settings','当前分组无法使用此模型，请核对模型权限。','This model is unavailable in your group. Check model access.','Este modelo não está disponível no seu grupo.'],
  MEDIA_OPTION_UNAVAILABLE:['settings','当前模型不支持这些输入或规格，请检查参数。','These inputs or settings are unsupported. Check the model settings.','Confira as entradas e os ajustes aceitos pelo modelo.'],
  QUOTE_UNAVAILABLE:['settings','当前规格没有可核实的本站报价，请核对模型和参数。','No verified price is available for these settings. Check the model and parameters.','Não há preço confirmado para estes ajustes. Confira o modelo e os parâmetros.'],
  MEDIA_BRIDGE_UNAVAILABLE:['retry','暂时无法核对制作服务状态，请稍后查看原任务或报价。','Production status is temporarily unavailable. Check the original task or quote again later.','Confira a tarefa ou cotação original mais tarde.']
}
// Reuse the pinned Quick workflows, localized labels, eligibility check and
// native change handler. An unavailable input can be edited, never executed.
export function adaptProduction(source) {
  function replace(find,after) {
    const next=source.replace(find,()=>after)
    if(next===source)throw Error('Unknown Quick build: '+find.slice(0,60))
    source=next
  }
  replace('import { failure, isImageOutput,','import { failure as studioFailure, isImageOutput,')
  replace('const reviewIssue = ref<"settings" | "retry">("retry");',`const reviewIssue = ref<"settings" | "retry" | "blocked">("retry");
const cbQuoteIssues:Record<string,["settings" | "retry" | "blocked",string,string,string]>=${JSON.stringify(quoteIssues)};
function cbQuoteIssue(message:string){
  if(!Object.hasOwn(cbQuoteIssues,message))return;
  const [action,zh,en,pt]=cbQuoteIssues[message]!;
  return {action,text:words.value(zh,en,pt)};
}
function failure(cause:unknown) {
  return (cause instanceof Error ? cbQuoteIssue(cause.message)?.text : undefined) ?? studioFailure(cause);
}`)
  replace('reviewIssue.value = reviewQuoteRecovery(message);',
    'reviewIssue.value = cbQuoteIssue(message)?.action ?? reviewQuoteRecovery(message);')
  replace('v-else-if="!reviewRecovery" type="button" class="approvalEdit"',
    'v-else-if="!reviewRecovery && reviewIssue !== \'blocked\'" type="button" class="approvalEdit"')
  replace('  return reviewQuoteRecovery(message) === "settings"',`  const issue = cbQuoteIssue(message);
  if (issue) return issue.text;
  return reviewQuoteRecovery(message) === "settings"`)
  replace('  if (hasFirst || reviewBoundMedia.value.length === 1)',`  if (intent.value === "references" && reviewBoundMedia.value.length === 1)
    return words.value("单图参考生视频 (R2V)", "Single-reference video (R2V)", "Vídeo com uma referência (R2V)");
  if (hasFirst || reviewBoundMedia.value.length === 1)`)
  replace('const { segmentGroup, moveSegmentFocus } = useSegmentedIndicator(() => [taskOptions.value, intent.value]',`const cbMethods = computed(() => {
  const workflows=quickWorkflows[categoryOf(kind.value)];
  const allowed=new Set<Intent>(taskOptions.value.map(option=>option.value));
  return Object.entries<Intent[]>(workflows).flatMap(([id,tasks])=>{
    const rows=tasks.filter(task=>(!props.approvedReferences || task==="references") &&
      (!proposedModes.value || proposedModes.value.includes(task))).map(task=>({
        key:task,name:taskNames.value[task],available:allowed.has(task),
        models:models.value.filter(m=>categoryOf(m.type as Kind)===categoryOf(kind.value) && supports(m,task)).map(m=>m.label).join(" · ")
      }));
    return rows.length ? [{id,rows}] : [];
  });
});
const cbPreview = computed(() => !props.reviewProposal && !props.approvedReferences &&
  cbMethods.value.flatMap(group=>group.rows).find(row=>row.key === intent.value && !row.available));
const cbUnavailable:Record<string,[string,string][]>=${JSON.stringify(unavailable)};
const cbOtherModels=computed(()=>cbUnavailable[categoryOf(kind.value)+"/"+intent.value]??[]);
const cbQuery=ref("");
const cbFilteredModels=computed(()=>cbOtherModels.value.filter(row=>row.join(" ").toLowerCase().includes(cbQuery.value.trim().toLowerCase())));
watch([kind,intent],()=>cbQuery.value="");
const cbPicker = ref<HTMLDetailsElement>();
function cbChoose(task: Intent) {
  chooseInputMethod(task);
  if (cbPicker.value) {
    cbPicker.value.open = false;
    cbPicker.value.querySelector('summary')?.focus();
    cbPicker.value.scrollIntoView({block:'nearest'});
  }
}
const { segmentGroup, moveSegmentFocus } = useSegmentedIndicator(() => [taskOptions.value, intent.value]`)
  replace('      <div v-if="inline && !reviewPanel && !approvedReferences" class="types"',`      <details class="cbMethods" ref="cbPicker" v-if="!reviewPanel && cbMethods.length">
        <summary>{{ words('查看输入方式和模型','Input methods and models','Entradas e modelos') }}<span v-if="!modelsLoading && cbPreview"> · {{ cbPreview.name }}</span></summary>
        <p>{{ words('仅可使用当前分组已授权且有本站报价的模型。','Only models priced here and authorized for your group can be used.','Verifique arquivos e preços antes de enviar.') }}</p>
        <div v-for="section in cbMethods" :key="section.id" class="cbMethodGroup">
          <button v-for="method in section.rows" :key="method.key" type="button" :data-cb-method="method.key"
            :disabled="busy || modelsLoading || (!method.available && !!(reviewProposal || approvedReferences))" :aria-pressed="intent===method.key" :data-available="method.available"
            @click="cbChoose(method.key)">
            <span>{{ method.name }}</span>
            <small>{{ method.available ? method.models : words('当前分组无可用报价','No eligible offer','Indisponível neste grupo') }}</small>
          </button>
        </div>
      </details>
      <p v-if="cbPreview && !modelsLoading" role="status" class="cbPreview" :data-cb-preview="cbPreview.key">
        <b>{{ cbPreview.name }}</b>
        {{ words('当前分组没有已授权且具备本站费率的模型。可以查看选项，无法提交或扣费。',
          'No model with a confirmed price is authorized for this group. You can review options without submitting or spending.',
          'Indisponível neste grupo. Edite as opções gerais sem orçamento ou envio.') }}
      </p>
      <details v-if="!reviewPanel && cbOtherModels.length" :key="kind+intent" class="cbUnavailable">
        <summary>{{ words("未开放的原版模型","Unavailable original models","Modelos indisponíveis") }} · {{ cbOtherModels.length }}</summary>
        <p>{{ words("这些原版线路没有本站确认费率，不能提交或扣费。","No confirmed local price for these routes. Submission and billing are disabled.","Sem preço confirmado. Envio e cobrança indisponíveis.") }}</p>
        <input v-if="cbOtherModels.length>8" type="search" v-model="cbQuery" :aria-label="words('搜索未开放型号','Find unavailable models','Buscar modelos')" :placeholder="words('搜索型号','Search models','Buscar modelos')" />
        <div class="cbDisabledList">
          <button v-for="(row,index) in cbFilteredModels" :key="index" type="button" disabled>
            <span>{{ row[0] }}</span><small>{{ row[1] }}</small>
          </button>
          <span v-if="!cbFilteredModels.length">{{ words('没有匹配的模型','No matching model','Nenhum modelo') }}</span>
        </div>
      </details>
      <div v-if="inline && !reviewPanel && !approvedReferences" class="types"`)
  replace('  if (!taskOptions.value.some(item => item.value === intent.value)) chooseTask(', '  if (!cbPreview.value && !taskOptions.value.some(item => item.value === intent.value)) chooseTask(')
  replace('const ready = computed(() => detailReady.value', 'const ready = computed(() => !cbPreview.value && detailReady.value')
  replace('class="modelCard" :disabled="busy || modelsLoading', 'class="modelCard" :disabled="busy || !!cbPreview || modelsLoading')
  replace('<label v-if="activeModelTasks.length > 1"', '<label v-if="!cbPreview && activeModelTasks.length > 1"')
  replace('function quoteFailureMessage(message: string) {',`function cbFundingText(price: unknown) {
  const usd=(price as {comparisonCostUsd?:number})?.comparisonCostUsd;
  const amount=typeof usd==="number" && Number.isFinite(usd) && usd>=0 ? " · $"+String(usd) : "";
  const account=words.value("媒体钱包","Media wallet","Carteira de mídia");
  const terms=kind.value==="image"
    ? words.value("按成功张数结算，不超过确认上限。","Per successful image, capped at approval.","Por imagem entregue, até o limite confirmado.")
    : words.value("按秒预留，最终以原账单核销。","Reserved per second, settled against usage.","Reserva por segundo, conforme o uso.");
  return account+amount+" · "+terms;
}
function quoteFailureMessage(message: string) {`)
  replace('        <p v-if="displayedPrice" role="status" class="priceLine">',`        <p class="cbFunding" v-if="displayedPrice && (kind==='image' || kind==='video')">{{ cbFundingText(displayedPrice) }}</p>
        <p v-if="displayedPrice" role="status" class="priceLine">`)
  replace('      <div class="approvalFooter">',`      <p class="cbFunding" v-if="!pendingResult && reviewPrice && reviewPayload===reviewSource && (kind==='image' || kind==='video')">{{ cbFundingText(reviewPrice) }}</p>
      <div class="approvalFooter">`)
  for (const owner of ["displayedPrice", "reviewPrice", "active"]) {
    const label=owner+".credits }}"
    const suffix=owner==="active" ? "" : "</strong>"
    replace(label+suffix+" {{ words('积分', 'credits', 'créditos') }}",
      label+suffix+" {{ words('制作配额', "+owner+".credits === 1 ? 'quota unit' : 'quota units', 'unidades de cota') }}")
  }
  for (const prefix of ["Generate · up to ", "Generate · "]) {
    replace('"'+prefix+'{0} credits"', 'displayedPrice.credits === 1 ? "'+prefix+'{0} quota unit" : "'+prefix+'{0} quota units"')
  }
  replace("Reference pricing is ready. Confirm the credits to generate.", "Reference pricing is ready. Confirm the quote to generate.")
  replace("当前模型无法提供可核实的积分报价","当前模型无法提供可核实的制作报价")
  replace("暂时无法取得积分报价","暂时无法取得制作报价")
  replace("素材估价完成，请确认本次积分。","素材估价完成，请确认本次制作配额。")
  replace('<style scoped>',`<style scoped>
.cbUnavailable{font-size:12px;line-height:1.5;margin:0 0 8px;min-width:0}
.cbUnavailable summary{color:var(--fari-work-muted);cursor:pointer;padding-block:5px}
.cbUnavailable input{width:100%;font-size:16px}
.cbUnavailable p{margin:0 0 6px}
.cbDisabledList{max-height:170px;overflow:auto;overscroll-behavior:contain}
.cbDisabledList button:disabled{display:grid;width:100%;gap:2px;text-align:start;overflow-wrap:anywhere;border:0;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent);padding:6px;color:var(--fari-work-muted);background:none;cursor:not-allowed}
.cbDisabledList small{overflow-wrap:anywhere}
.cbPreview {margin:4px 0 10px;line-height:1.55;font-size:13px;padding:10px;background:color-mix(in srgb,var(--fari-work-accent) 7%,transparent);border-radius:8px}
.cbPreview b {display:block;margin-bottom:3px}
.cbFunding,.cbMethods p {margin:5px 0;font-size:12px;line-height:1.5;opacity:.8}
.cbMethods {margin:2px 0 10px;font-size:13px}
.cbMethods summary {cursor:pointer;line-height:1.9;color:var(--fari-work-accent)}
.cbMethodGroup {padding:5px 0;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}
.cbMethodGroup button {display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;text-align:left;border:0;background:none;color:inherit;border-radius:6px;padding:7px 6px;cursor:pointer}
.cbMethodGroup button:disabled {cursor:default}
.cbMethodGroup small {text-align:right;overflow-wrap:anywhere;max-width:52%;opacity:.74}
.cbMethodGroup button:not(:disabled):hover,.cbMethodGroup button[aria-pressed=true] {background:color-mix(in srgb,var(--fari-work-accent) 12%,transparent);color:var(--fari-work-accent)}
`)
  return source
}

// The shared nodes API appends its 16-hex content revision to the built-in
// TrumanMap URL. Accept that exact same-origin path, with or without revision.
export function adaptPrevis(source) {
  const original='item.url === `/api/nodes/files?name=${nodeName}`'
  if (!source.includes(original)) throw Error('Unsupported TrumanMap catalog')
  return source.replace(original,()=>String.raw`typeof item.url === "string" && /^\/api\/nodes\/files\?name=trumanMap(?:&v=[0-9a-f]{16})?$/.test(item.url)`)
}

// On reload, the native production chooser is no longer mounted for a film
// that already has video. Only recover a single unambiguous route from that
// film's stored runs. The server still rechecks entitlement, files, price
// and approval for each remaining step.
export function adaptFilmResume(source) {
  const attr=':requested-model="layoutModel ?? plan.requestedModel"'
  const anchor='const activeLayout=computed('
  if(source.split(attr).length!==3 || !source.includes(anchor))throw Error('Unsupported film review component')
  return source.replace(attr,':requested-model="layoutModel ?? plan.requestedModel ?? cbPriorFilmModel"')
    .replace(anchor,`const cbPriorFilmModel=computed(()=>{
  const runs=props.relatedRuns?.filter(run=>run.mediaType==="video" && run.continuationOf===sourceId.value &&
    (!run.session || run.session===props.session) && (!run.turn || run.turn===props.turn));
  const id=runs?.[0]?.parameters?.modelId;
  return id && runs?.every(run=>run.parameters?.modelId===id) ? id : undefined;
});
`+anchor)
}
