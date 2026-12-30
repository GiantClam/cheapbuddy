// Adapted from MedrixAI/tokvi e29057b7, workbench/client/lib/{video,image}-request.ts.
// CheapBuddy sends only local Relay fields, no foreign group, credentials or raw user URLs.
import { failure } from './studio-account.mjs'
import { loadUpload, uuid } from './media-store.mjs'
export { uploadMedia, cleanupUploads } from './media-store.mjs'

const baseFields = ['id', 'kind', 'model', 'prompt', 'amount']
const videoFields = [...baseFields, 'mode', 'seconds', 'ratio', 'uploads']
const ratios = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']
const roles = {
  first_frame: ['frames', 'image', 1],
  last_frame: ['frames', 'image', 1],
  reference_image: ['reference', 'image', 9],
  reference_video: ['reference', 'video', 3],
  reference_audio: ['reference', 'audio', 3],
}

function validate(ok) {
  if (!ok) throw failure(400, 'INVALID_INPUT')
}

function fields(value, allowed) {
  validate(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key))
  )
}

async function references({ uploads = {}, mode }, context) {
  fields(uploads, Object.keys(roles))
  const items = []
  for (const [role, [required, kind, limit]] of Object.entries(roles)) {
    if (!Object.hasOwn(uploads, role)) continue
    const ids = uploads[role]
    validate(Array.isArray(ids) && ids.length <= limit && (!ids.length || mode === required))
    for (const id of ids) items.push({ id, role, kind })
  }
  validate(mode === 'text' || items.length > 0)

  const totals = { video: 0, audio: 0 }
  const content = []
  for (const { id, role, kind } of items) {
    const { url, inspection } = await loadUpload(context, kind, id)
    if (kind !== 'image') {
      const duration = inspection.durationUs
      if (!Number.isSafeInteger(duration) || duration < 2_000_000) throw failure(400, 'INVALID_MEDIA')
      totals[kind] += duration
      if (totals[kind] > 15_000_000) throw failure(400, 'INVALID_MEDIA')
    }
    const type = kind + '_url'
    content.push({ type, role, [type]: { url } })
  }
  return content
}

export async function buildPayload(input, context) {
  fields(input, input?.kind === 'video' ? videoFields : baseFields)
  const { id, kind, model, prompt, amount, mode, ratio, seconds } = input
  validate(typeof id === 'string' && uuid.test(id) && Number.isFinite(amount) && amount >= 0)
  validate(
    typeof prompt === 'string' && prompt.trim() && Array.from(prompt).length <= (kind === 'image' ? 10000 : 7000)
  )
  if (kind === 'image') {
    validate(['gpt-image-2.5', 'gpt-image-2.6'].includes(model))
    return { model, prompt: prompt.trim(), n: 1, size: '1024x1024', response_format: 'b64_json' }
  }
  validate(kind === 'video' && model === 'MiniMax-H3' && ['text', 'frames', 'reference'].includes(mode))
  validate(Number.isInteger(seconds) && seconds >= 4 && seconds <= 15)
  validate(ratios.includes(ratio) || (ratio === 'adaptive' && mode !== 'text'))
  const content = await references(input, context)
  return {
    model,
    prompt: prompt.trim(),
    seconds,
    ratio,
    resolution: '768P',
    context_ir_enabled: false,
    aigc_watermark: false,
    ...(content.length ? { content } : {}),
  }
}
