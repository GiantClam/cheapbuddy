import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {Script} from 'node:vm'
import {patchSessionTitle} from './session-title-build.mjs'

// Exercise the pinned title guard, mention expansion, truncation and fallbacks
// in isolation, without starting a server or writing to the session store.
const agent = readFileSync(new URL('../toonflow/apps/server/src/agent/runtime/index.ts', import.meta.url), 'utf8')
const start = agent.indexOf('if (firstMessage && (automation || attachments.length')
const end = agent.indexOf('const original = getAgentUserMessage(history, entry.id)', start)
assert.ok(start >= 0 && end > start)
const hook = agent.slice(start, end)
const script = new Script(stripTypeScriptTypes(patchSessionTitle(hook)))
const instructions = '\n\n[平台已确认素材用途（必须严格遵守，不可将人物图当作商品图）]\n- 素材 1（photo.png）'

function title(original, {existing, ...options} = {}) {
  const writes = []
  const history = {
    getSessionName: () => existing,
    getBranch: () => [{type: 'message', message: {role: 'user'}}],
    appendSessionInfo: name => writes.push(name),
  }
  script.runInNewContext({
    history, firstMessage: true, automation: undefined, interactiveStudio: true,
    attachments: [{name: 'photo.png'}], mentions: [],
    studioOriginalPrompt: original, prompt: (original ?? '') + instructions, ...options,
  })
  return writes
}

test('attachment titles use the original caption and expand mentions before truncation', () => {
  assert.deepEqual(title('  松林记录 · 归纳附件中的三个主题  '), ['松林记录 · 归纳附件中的三个主题'])
  assert.deepEqual(title('{{mention:1}}' + 'x'.repeat(60), {mentions: [{id:'1', label:'树'}]}),
    ['@树' + 'x'.repeat(58)])
})

test('an empty or whitespace-only caption falls back to the attachment name', () => {
  for (const caption of ['', '   \n']) assert.deepEqual(title(caption), ['photo.png'])
})

test('literal instructions entered by the user remain part of the title', () => {
  const original = '摘录' + instructions
  assert.deepEqual(title(original), [original.slice(0, 60)])
})

test('manual names, subsequent messages and automation names keep their priority', () => {
  assert.deepEqual(title('新问题', {existing: '手动标题'}), [])
  assert.deepEqual(title('再问', {firstMessage: false}), [])
  assert.deepEqual(title('描述', {automation: {name:'每日摘要'}}), ['每日摘要'])
  assert.deepEqual(title('原文', {interactiveStudio: false, prompt: '任务内容'}), ['任务内容'])
  assert.deepEqual(title(undefined, {prompt: '旧版内容'}), ['旧版内容'])
})

test('resuming is idempotent and unknown or duplicate title hooks fail closed', () => {
  const patched = patchSessionTitle(agent)
  assert.equal(patchSessionTitle(patched), patched)
  for (const invalid of ['', hook + hook, patched + hook]) {
    assert.throws(() => patchSessionTitle(invalid), /exactly one/)
  }
})
