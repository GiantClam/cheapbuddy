// Exercise the exact functions injected into the pinned Quick dialog without
// requiring a browser, a user session or any model service.
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {runInNewContext} from 'node:vm'
import {adaptProduction} from './production-ui.mjs'
import {reviewQuoteRecovery} from '../fari/services/web/toonflow/deploy/modes/ui/studioReviewQuote.ts'

const raw=readFileSync(new URL('../fari/services/web/toonflow/deploy/modes/ui/FariStudioQuick.vue',import.meta.url),'utf8')
const adapted=adaptProduction(raw)
function portion(start,end){
  const a=adapted.indexOf(start),b=adapted.indexOf(end,a)
  assert.ok(a>=0&&b>a,start)
  return stripTypeScriptTypes(adapted.slice(a,b))
}
const review=portion('const reviewIssue = ref','const reviewNotice = ref')+
  portion('function quoteFailureMessage(','async function editReviewSettings(')
const label=portion('const reviewModeLabel = computed','const blockedSilentTextFallback = computed')
const ref=value=>({value})
const words=locale=>ref((...variants)=>variants[locale])

test('5.9 · Quick shows localized next actions, clears old approvals and keeps unknown failures intact',()=>{
  assert.match(adapted,/import \{ failure as studioFailure, isImageOutput,/)
  assert.match(adapted,/v-else-if="!reviewRecovery && reviewIssue !== 'blocked'"[^>]*@click="retryReview"/)
  const blocked=['TEMPLATE_STEP_DISABLED','TEMPLATE_UNKNOWN','TEMPLATE_CONTEXT_REQUIRED','TEMPLATE_CONTEXT_CHANGED']
  const settings=['TEMPLATE_MODEL_UNAVAILABLE','TEMPLATE_FORMAT_UNAVAILABLE','TEMPLATE_OPENING_FRAME_REQUIRED',
    'TEMPLATE_STYLE_REFERENCE_REQUIRED','TEMPLATE_REFERENCE_REQUIRED','MEDIA_MODEL_UNAVAILABLE',
    'MEDIA_OPTION_UNAVAILABLE','IMAGE_EDIT_NOT_AUTHORIZED','QUOTE_UNAVAILABLE']
  for(const locale of [0,1,2]){
    const context={Error,ref,reviewQuoteRecovery,words:words(locale),reviewPrice:ref(),reviewExecutable:ref(),
      reviewPreparation:ref(),reviewFault:ref(),studioFailure:cause=>'fallback:'+cause.message,
      localizeStudioFeedback:message=>'original:'+message}
    const ui=runInNewContext(review+'\n;({showReviewFailure,reviewIssue,failure})',context)
    for(const code of [...blocked,...settings,'MEDIA_BRIDGE_UNAVAILABLE']){
      context.reviewPrice.value={credits:10}
      context.reviewExecutable.value={id:'stale'}
      context.reviewPreparation.value=true
      const err=new Error(code)
      ui.showReviewFailure(err)
      assert.equal(ui.reviewIssue.value,blocked.includes(code)?'blocked':settings.includes(code)?'settings':'retry')
      assert.equal(context.reviewPrice.value,undefined)
      assert.equal(context.reviewExecutable.value,undefined)
      assert.equal(context.reviewPreparation.value,false)
      const text=context.reviewFault.value
      assert.equal(text,ui.failure(err))
      assert.ok(text.length>10&&!text.includes(code))
      assert.equal(/[\u4e00-\u9fff]/.test(text),locale===0)
    }
    for(const unknown of ['new status','TEMPLATE_STEP_DISABLED pasted','constructor','__proto__']){
      const err=new Error(unknown)
      ui.showReviewFailure(err)
      assert.equal(ui.reviewIssue.value,'retry')
      assert.equal(context.reviewFault.value,'original:'+unknown)
      assert.equal(ui.failure(err),'fallback:'+unknown)
    }
    ui.showReviewFailure(new Error('This model has no verified credit quote.'))
    assert.equal(ui.reviewIssue.value,'settings')
    assert.ok(!context.reviewFault.value.includes('original:'))
  }
})

test('5.9 · T106 style reference stays R2V in the review dialog, T105 opening frame stays I2V',()=>{
  for(const locale of [0,1,2]){
    function mode(intent,n,refs={},kind='video'){
      return runInNewContext(label+'\n;reviewModeLabel',{computed:fn=>fn(),kind:ref(kind),words:words(locale),
        intent:ref(intent),reviewBoundMedia:ref(Array(n).fill({})),references:refs})
    }
    assert.match(mode('references',1),/R2V/)
    assert.match(mode('singleImage',1),/I2V/)
    assert.match(mode('endFrameOptional',1,{first:true}),/I2V/)
    assert.match(mode('startEndRequired',2,{first:true,last:true}),/FLF2V/)
    assert.match(mode('references',2),/R2V/)
    assert.match(mode('text',0),/T2V|Text-to-video|Texto para vídeo/)
    assert.match(mode('singleImage',1,{},'image'),/I2I|Imagem guiada/)
  }
})
