import { modes, ratios, restoreDraft } from './studio.js';

const key = owner => 'cb-studio-templates-v1:' + owner;
const text = (value, limit) => typeof value === 'string' ? Array.from(value).slice(0, limit).join('') : '';
const thumbnails = {
  landscape: new URL('./assets/landscape.webp', import.meta.url).href,
  product: new URL('./assets/product.webp', import.meta.url).href,
  portrait: new URL('./assets/portrait.webp', import.meta.url).href,
  city: new URL('./assets/city.webp', import.meta.url).href,
};

export function templateParameters(value = {}) {
  if (value.kind === 'image') return {
    kind: 'image', imagePrompt: text(value.imagePrompt, 10000),
    imageModel: ['gpt-image-2.6', 'gpt-image-2.5'].includes(value.imageModel) ? value.imageModel : 'gpt-image-2.6',
  };
  return {
    kind: 'video', mode: modes.includes(value.mode) ? value.mode : 'text', prompt: text(value.prompt, 7000),
    seconds: Number.isInteger(value.seconds) && value.seconds >= 4 && value.seconds <= 15 ? value.seconds : 6,
    ratio: [...ratios, 'adaptive'].includes(value.ratio) ? value.ratio : '16:9',
  };
}

function normalize(rows) {
  const seen = new Set();
  return (Array.isArray(rows) ? rows : []).filter(item => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 ||
      typeof item.name !== 'string' || !item.name.trim() || !item.parameters || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).slice(0, 30).map(item => ({ id: item.id, name: text(item.name.trim(), 60), parameters: templateParameters(item.parameters) }));
}

export function readTemplates(storage, owner) {
  try {
    const raw = storage.getItem(key(owner));
    return raw?.length <= 1000000 ? normalize(JSON.parse(raw)) : [];
  } catch { return []; }
}

// Called only by explicit save/delete actions. Drafts and results never use this store.
export function saveTemplates(storage, owner, templates) {
  storage.setItem(key(owner), JSON.stringify(normalize(templates)));
}

export const applyTemplate = (template, models) => restoreDraft(templateParameters(template.parameters), models);

export function builtInTemplates(lang) {
  const en = lang === 'en';
  return [
    { id: 'landscape', name: en ? 'Cinematic landscape' : '电影感风景', parameters: { kind: 'video', mode: 'text', seconds: 6, ratio: '16:9',
      prompt: en ? 'A mountain valley at sunrise. Mist drifts over pine forests as the camera slowly moves forward. Cinematic natural light.'
        : '清晨的山谷，薄雾掠过松林，镜头缓缓向前推进。电影感自然光，画面宁静而有层次。' } },
    { id: 'product', name: en ? 'Product ad' : '产品广告', parameters: { kind: 'video', mode: 'text', seconds: 6, ratio: '16:9',
      prompt: en ? 'An unbranded cream skincare bottle on travertine. Warm sunlight and soft leaf shadows. A slow close-up camera move, premium product advertising.'
        : '奶油色护肤瓶静置在浅色石台上，暖阳与树叶的影子掠过瓶身，镜头缓慢推近，呈现简洁的高级产品广告。' } },
    { id: 'portrait', name: en ? 'Editorial portrait' : '人像写真', parameters: { kind: 'image', imageModel: 'gpt-image-2.6',
      imagePrompt: en ? 'An editorial portrait of an adult woman in an ivory shirt by a window. Soft natural light, a muted background and realistic skin texture.'
        : '窗边一位身穿米白色衬衫的成年女性，自然光勾勒面部轮廓，低饱和背景，保留真实肌肤质感，杂志人像摄影。' } },
    { id: 'city', name: en ? 'City walk' : '城市漫游', parameters: { kind: 'video', mode: 'text', seconds: 6, ratio: '16:9',
      prompt: en ? 'A quiet city street at blue hour. A tram passes old buildings as warm lights reflect on wet pavement. The camera moves slowly along the street.'
        : '蓝调时刻的城市街道，有轨电车缓缓经过老建筑，暖色灯光映在雨后路面上，镜头沿街平稳前行，电影感夜景。' } },
  ].map(item => ({ ...item, thumbnail: thumbnails[item.id] }));
}
