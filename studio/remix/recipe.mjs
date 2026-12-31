// Local, deterministic translation of Gateway template_replication.go. A plan
// describes input compatibility only. It never grants model or billing access.
const image = 'mind/atlascloud-media/gpt-image-2-5-flare-edit'
const video = 'mind/atlascloud-media/seedance-2-0-fast-i2v'
const roles = new Map(Object.entries({person:1,pet:1,object:1,couple:2,parent_child:2,family:4}))
const text = value => typeof value === 'string' && value.trim().length > 0
const imageAlias = /@?(?:图片|图|image|reference)[ _]*([1-9][0-9]*)/gi
const videoAlias = /@?(?:视频|video)[ _]*([1-9][0-9]*)/gi
const crop = 'Render a square image. Compose the complete 9:16 vertical shot inside the central 56% of its width. Keep every important subject, gesture and prop inside that central area. Extend only the background to the left and right for cropping, without borders, bars, inset photos or UI.'

// Some templates repeat the movie directions in the final still prompt.
// Keep the shot timings and visible lip movements while omitting audio cues.
function visuals(value) {
  return value
    .replace(/ORIGINAL (?:ENVIRONMENTAL )?AUDIO(?: ONLY)?[.:][\s\S]*?(?:spoken dialogue|recognizable recording)\./gi,'')
    .replace(/Maintain the original environmental audio instruction\./gi,'')
    .replace(/SILENT SOUNDTRACK\.[^.]*digital-silence audio track for the full duration\./gi,'')
    .replace(/AUDIO CONTINUITY\. The soundtrack stays digitally muted throughout every visual action\./gi,'')
    .replace(/四、音频设计[\s\S]*?(?=五、严格禁止事项)/g,'')
    .replace(/(?:声音使用|音频为|配乐和环境音|音轨可|声音可后期)[^。]*。/g,'')
    .replace(/(?:使用)?原创[^，。\n]*(?:鼓点节奏|鼓点|器乐|打击乐|合成器节拍)，/g,'')
    .replaceAll('轻快授权 disco 与 samba 鼓点，','')
    .replaceAll('灯光随着巴西摇滚鼓点闪动','灯光有节奏地闪动')
    .replaceAll('随着节拍唱歌','做出有节奏的演唱口型')
    .replaceAll('猫咪张嘴发出自然叫声','猫咪自然张嘴做出鸣叫口型')
    .replace(/全片左下角固定复刻原视频UI[^。]*。UI固定[^。]*。/g,'')
    .replace(/生成(?:一段|一条)?[\d.]+秒、/g,'生成')
    .replace(/(?:720[×x]1280|720[pP]|30fps)、?/gi,'')
    .replace(videoAlias,'the described action timeline')
    .replace(/source video's/gi,'the described template’s')
    .replace(/source video/gi,'template action description')
    .trim()
}

function validBindings(c) {
  if (!Array.isArray(c.inputs) || c.inputs.length < 1 || c.inputs.length > 3 ||
      !Array.isArray(c.subjects) || c.subjects.length < 1 || c.subjects.length > 8) return false
  const slots = new Set(c.inputs.map(u=>u?.slot_index))
  if (slots.size !== c.inputs.length || new Set(c.subjects.map(s=>s?.id)).size !== c.subjects.length) return false
  return c.subjects.every(s=>s && [s.id,s.selector,s.target,s.timeline].every(text) &&
      (s.input_slot === 0 || slots.has(s.input_slot)) && text(s.first_state) === text(s.last_state)) &&
    c.inputs.every(u=>Number.isSafeInteger(u?.slot_index) && u.slot_index>0 &&
      c.subjects.filter(s=>s.input_slot===u.slot_index).length === roles.get(u.kind))
}

function frameStep(c,kind,base,photos) {
  const opening = c.independent_first_frame && kind==='first'
  const inputs = [...(base?[base]:[]),...(opening?[]:photos)]
  const index = n => inputs.indexOf('photo:'+n)+1
  const instructions = ['Create a single '+kind+' frame.']
  if (opening) instructions.push('Use IMAGE 1 for composition only. Create an independent fictional performer. Never infer or blend a real person from a later frame.')
  else if (!base) instructions.push('Construct this scene using only the uploaded adult identity in IMAGE 1.')
  else {
    instructions.push('Use IMAGE 1 for camera, scene layout, lighting and props. Edit only the designated subjects.')
    instructions.push(base==='first'||base==='last'
      ? 'This is an already personalized state. Preserve supporting characters and relationships. Correct any identity drift using the assigned photos.'
      : 'The template actors in IMAGE 1 are placeholders. They cannot supply the designated identities.')
  }
  if (!opening) {
    instructions.push('One upload can show multiple subjects. Never merge, duplicate or swap identities. Ignore the uploads’ backgrounds.')
    if (c.inputs.some(u=>u.kind!=='pet' && u.kind!=='object')) {
      instructions.push('Redraw the whole person, clothing and footwear. Preserve recognizable facial features, skin tone, age, hair and proportions as instructed.')
      if (c.wardrobe_prompt) instructions.push(c.wardrobe_prompt)
    }
  }
  for (const s of c.subjects) {
    const slot = c.inputs.find(u=>u.slot_index===s.input_slot)
    let binding
    if (!slot) binding = s.selector+'. Keep this supporting role distinct from uploaded identities.'
    else if (opening) binding = 'Independent fictional opening performer.'
    else {
      binding = 'Only '+s.selector+' in IMAGE '+index(s.input_slot)+' supplies this role ('+slot.kind+').'
      if (slot.kind==='pet') binding += ' Preserve species, fur markings and distinctive features.'
      if (slot.kind==='object') binding += ' Preserve shape, material, colors and markings. Never add faces or limbs.'
    }
    instructions.push('Role '+s.id+'. '+binding+' Target '+s.target+'. '+(s[kind+'_state'] || s.timeline))
  }
  const scene = c[kind+'_prompt'].replace(imageAlias,(original,n)=>{
    // Explicitly numbered IMAGE references already count the scene image.
    if (/^IMAGE /i.test(original) && Number(n)<=inputs.length) return original
    return index(n) ? 'the assigned subject in IMAGE '+index(n) : 'the designated subject'
  }).replaceAll('@图片','the assigned photo subjects')
  const instant = kind==='first'
    ? 'Render the opening instant only, before later entrances, reactions or reveals.'
    : 'Render only the final settled instant after the described action.'
  instructions.push(c.preserve,scene,instant,'Match perspective, gaze, scale, occlusion and shadows. Exclude logos, watermarks and overlays.',crop)
  return {kind,prompt:visuals(instructions.join('\n')),inputs}
}

function videoStep(c) {
  const directions = ['Create a silent 9:16 video lasting exactly '+c.duration+' seconds. Visuals only. Start on the approved first frame and finish on the approved last frame. Preserve camera timing, action order, role continuity and occlusions. No inset photos or UI.']
  if (c.independent_first_frame) directions.push('Keep the fictional opening performer separate from the adult ending identity. Transition only under complete occlusion.')
  for (const s of c.subjects) {
    directions.push(['Role '+s.id+'. '+s.target+'.',s.timeline,s.first_state && 'Start '+s.first_state,s.last_state && 'End '+s.last_state].filter(Boolean).join(' '))
  }
  directions.push(c.preserve,c.video_prompt,'Fit the action timeline to exactly '+c.duration+' seconds. Do not insert a freeze, an extra cut or an additional ending. Maintain the assigned identities through motion and occlusion.')
  const prompt = visuals(directions.join('\n')).replace(imageAlias,'the corresponding subject in the approved endpoints').replaceAll('@图片','the subjects in the approved endpoints')
  return {kind:'video',prompt,inputs:['first','last']}
}

export function planFor(row) {
  let params
  try { params = typeof row?.default_params==='string' ? JSON.parse(row.default_params) : row?.default_params }
  catch { return {candidate:false,reason:'UNSUPPORTED_RECIPE',seconds:0,steps:[]} }
  const c = params?.replication
  const workflow = row?.workflow
  const seconds = Number.isSafeInteger(c?.duration) ? c.duration : 0
  const deny = (reason='UNSUPPORTED_RECIPE') => ({candidate:false,reason,seconds,steps:[]})
  if (workflow?.kind==='legacy') return deny('LEGACY_WORKFLOW')
  if (workflow?.sourceVideoRequired || c?.source_video_url || c?.video_model==='mind/atlascloud-media/kling-video-o3-std-video-edit') return deny('SOURCE_VIDEO_REQUIRED')
  if (workflow?.fixed_soundtrack || c?.fixed_soundtrack) return deny('SOUNDTRACK_REQUIRED')
  if (workflow?.privateLastFrame) return deny('ASSETS_MISSING')
  if (!c || workflow?.kind!=='replication' || c.enabled!==true || workflow?.hasLastFrame!==true ||
      workflow.privateLastFrame!==false || workflow.sourceVideoRequired!==false || workflow.fixed_soundtrack!==false ||
      ![1,2,3].includes(c.version) || c.version!==workflow.version || c.mode!=='first_last' ||
      (c.version===3 ? c.independent_first_frame!==true : !!c.independent_first_frame) || c.keyframe_prompt_version!==1 ||
      c.aspect_ratio!=='9:16' || c.resolution!=='720p' || seconds<4 || seconds>15 ||
      c.model_policy!=='pinned' || c.image_model!==image || c.video_model!==video ||
      row.models?.image!==image || row.models?.video!==video || c.last_frame_framing ||
      ![undefined,'first','last'].includes(c.priority_frame) ||
      (c.independent_first_frame && (c.priority_frame==='last' || c.last_scene_image_url)) ||
      ![c.preserve,c.first_prompt,c.last_prompt,c.video_prompt].every(text) ||
      !validBindings(c) || c.inputs.length!==workflow.slots) return deny()
  const scene = c.scene_image_url || row.detail_url
  const local = path => typeof path==='string' && /^\/chat\/remix\/media\/[\w-]+\.(?:jpg|png|webp)$/.test(path) &&
    path.startsWith('/chat/remix/media/'+row.slug+'-')
  if (!local(scene) || c.last_scene_image_url && !local(c.last_scene_image_url)) return deny('ASSETS_MISSING')
  const photos = [...c.inputs].sort((a,b)=>a.slot_index-b.slot_index).map(u=>'photo:'+u.slot_index)
  const lastFirst = c.priority_frame==='last'
  const first = frameStep(c,'first',lastFirst && !c.last_scene_image_url ? 'last' : scene,photos)
  const last = frameStep(c,'last',c.independent_first_frame ? null : c.last_scene_image_url || (lastFirst ? scene : 'first'),photos)
  const steps = [...(lastFirst?[last,first]:[first,last]),videoStep(c)]
  if (steps.some(s=>s.inputs.length>4 || [...s.prompt].length>(s.kind==='video'?7000:10000))) return deny()
  return {candidate:true,reason:null,seconds,steps}
}
