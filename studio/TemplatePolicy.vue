<script setup lang="ts">
import {computed} from 'vue'
import {words} from './studio'
import {templateRules} from './CBTemplateIndex'
const props=defineProps<{templateId:string}>()
const rule=computed(()=>templateRules[props.templateId])
const source=computed(()=>{
  const item=rule.value
  if(item.reference==='first-frame')return words.value('先上传首帧','Upload an opening frame','Envie o primeiro quadro')
  if(item.reference==='product')return words.value('先上传商品原图','Upload the product image','Envie a foto do produto')
  if(item.reason==='STYLE_REFERENCE_REQUIRED')return words.value('先上传风格参考图','Upload a style reference','Envie uma referência de estilo')
  if(item.reference==='image')return words.value('需要已授权的参考图','Licensed reference image required','Imagem autorizada necessária')
  return words.value('可从文字开始','Text input supported','Pode começar por texto')
})
</script>
<template>
  <section v-if="rule" class="cb-guide" :data-template-step="rule.step">
    <strong v-if="rule.step==='disabled'">{{words('仅可准备方案 · 制作已禁用','Planning only · Production disabled','Apenas planejamento')}}</strong>
    <template v-else>
      <strong>{{rule.step==='visual' ? words('可询价步骤 · 单个无声镜头','Quote separately · One silent shot','Cotação por cena sem áudio') : words('可询价步骤 · 商品首图编辑','Quote separately · Product image edit','Cotação da imagem do produto')}}</strong>
      <p>{{source}} · {{rule.models.join(' / ')}}</p>
      <p v-if="rule.step==='visual'">{{rule.minSeconds}}–{{rule.maxSeconds}} {{words('秒','s','s')}} · 768P · 16:9 / 9:16</p>
      <p v-else>1 × 1024 × 1024 px</p>
    </template>
    <p class="cb-requirement">{{words(rule.zh,rule.en,rule.en)}}</p>
    <small>{{rule.step==='disabled'?words('可先选择模板并保留素材。','You can select this template and keep the assets.','Guarde o plano e os materiais.'):words('按当前分组核对模型和报价，确认后才制作。','Check the model and quote in your group before approving.','Confira o modelo e a cotação antes de aprovar.')}}</small>
  </section>
</template>
<style scoped>
.cb-guide{display:flex;flex-direction:column;gap:7px;text-align:left;margin:14px 0 8px;padding:13px 14px;border-radius:12px;background:#0b2130;color:#e5f4ff;border:1px solid #294358;line-height:1.5;overflow-wrap:anywhere;white-space:normal}
.cb-guide strong{color:#67eab7;font-size:14px}
.cb-guide[data-template-step=disabled] strong{color:#ffcb86}
.cb-guide p{font-size:14px;margin:0}
.cb-guide small{font-size:13px;color:#aec1d4}
</style>
