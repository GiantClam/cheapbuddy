<script setup lang="ts">
import {ref, watch} from 'vue'
import type {Preview} from './CBTemplateIndex'
const props=defineProps<{media:Preview, active:boolean, name:string}>()
const hover=ref(false)
watch(()=>[props.active,props.media],()=>{hover.value=false})
</script>
<template>
  <span class="cb-template-tile" @pointerenter="hover=true" @pointerleave="hover=false">
    <img v-if="media.poster" :src="media.poster" alt="" loading="lazy"/>
    <strong v-else>{{name}}</strong>
    <video v-if="hover&&active&&media.src" :src="media.src" muted playsinline autoplay loop aria-hidden="true"/>
  </span>
</template>
<style scoped>
.cb-template-tile {position:absolute;inset:0;display:grid;place-items:center;overflow:hidden;background:#0b1d2f;color:#9ff3d3}
.cb-template-tile strong{padding:12px;overflow-wrap:anywhere}
.cb-template-tile :is(img,video){position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#081520}
</style>
