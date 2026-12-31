// Run after studio/build.mjs using Node 24+. All writes are scoped to an isolated test tenant.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { SessionManager } from '../../.local/runtime/apps/server/node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js'
import { createFastAgentSessionLister } from '../../.local/runtime/apps/server/src/agent/runtime/studioAgentSessionList.ts'
import { planSessionCascade, stageSessionDeletion, removeStagedDeletion } from '../../.local/runtime/apps/server/src/routes/workspaces/fariSessionDeletion.ts'
import * as files from '../../.local/runtime/packages/file/src/index.ts'

const label = '松林记录 · 最早一条'
const memo = '跨日保留的附件'
const project = 'fari-project-00000000-0000-4000-8000-000000000001'
const list = createFastAgentSessionLister({ fs: files, getActiveSession: () => undefined, fallbackName: () => '新对话' })
const daysAgo = days => Date.now() - days * 86400000
const message = (role, content) => ({ role, content: [{ type: 'text', text: content }], timestamp: Date.now() })

function coldRead(cwd, count, afterDelete = false) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'read', cwd, String(count), String(afterDelete)], { encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  console.log(child.stdout.trim())
}

async function resume(cwd, count, afterDelete) {
  const directory = join(cwd, '.agent', 'sessions')
  const sessions = await list.list(directory)
  assert.equal(sessions.length, count)
  assert.equal(list.cacheSize(), Math.min(count, 2048))
  const match = sessions.filter(item => item.name.includes('最早一条'))
  if (afterDelete) {
    assert.equal(match.length, 0)
    console.log('Cold process after deletion:', count, 'visible, deleted title absent')
    return
  }
  assert.equal(match.length, 1)
  assert.equal(match[0].file, sessions.at(-1).file)
  const history = SessionManager.open(join(directory, match[0].file), directory, cwd)
  const entries = history.getBranch()
  const asset = entries.find(item => item.customType === 'toonflowUserMessage').data.attachments[0]
  assert.equal(await files.readFile(join(cwd, asset.path), 'utf8'), memo)
  assert.equal(entries.find(item => item.type === 'message').message.content[0].text, label)
  if (count === 2050) {
    history.appendMessage(message('user', '隔日续聊'))
    const reopened = SessionManager.open(history.getSessionFile(), directory, cwd)
    assert.equal(reopened.getBranch().at(-1).message.content[0].text, '隔日续聊')
  }
  console.log('Cold process:', count, 'sessions,', list.cacheSize(), 'cached, oldest readable with attachment', count === 2050 ? 'and resumed' : '')
}

async function noSpace(directory, original) {
  // Force an error on the temporary file after the first bytes were written, without filling the disk.
  const initial = await fs.readFile(original)
  const before = (await fs.readdir(directory)).sort()
  const realOpen = fs.open
  try {
    fs.open = async function (path, ...args) {
      const handle = await realOpen(path, ...args)
      if (path.startsWith(join(directory, '.write-'))) {
        handle.writeFile = async () => {
          await handle.write('partial')
          throw Object.assign(new Error('Fixture capacity exhausted'), { code: 'ENOSPC' })
        }
      }
      return handle
    }
    syncBuiltinESMExports()
    await assert.rejects(files.writeAtomic(join(directory, 'new.jsonl'), 'new', { exclusive: true }), { code:'ENOSPC' })
    await assert.rejects(files.writeAtomic(original, 'update'), { code:'ENOSPC' })
  } finally {
    fs.open = realOpen
    syncBuiltinESMExports()
  }
  assert.deepEqual(await fs.readFile(original), initial)
  assert.deepEqual((await fs.readdir(directory)).sort(), before)
  console.log('ENOSPC injection into writeAtomic: create and replace refused, original intact, no partials')
}

async function run(base) {
  const root = join(base, 'accountA')
  const cwd = join(root, project)
  const directory = join(cwd, '.agent', 'sessions')
  await fs.mkdir(directory, { recursive: true })
  await fs.mkdir(join(cwd, 'assets'))
  await files.writeAtomic(join(cwd, 'assets', 'memo.txt'), memo)
  let oldest
  for (let i = 0; i < 2050; i++) {
    const history = SessionManager.create(cwd, directory)
    const id = history.appendMessage(message('user', i ? '记录 ' + i : label))
    if (!i) {
      oldest = history.getSessionFile()
      history.appendCustomEntry('toonflowUserMessage', { messageId: id, content: label,
        attachments: [{ name:'memo.txt', path:'assets/memo.txt', mimeType:'text/plain' }] })
    }
    history.appendMessage(message('assistant', '本地历史样例'))
    const path = history.getSessionFile()
    const when = new Date(daysAgo(2051 - i))
    await fs.utimes(path, when, when)
    if (i === 50 || i === 2049) {
      const current = await list.list(directory)
      assert.equal(current.length, i + 1)
      assert.equal(current.at(-1).name, label)
      coldRead(cwd, i + 1)
    }
  }
  const rows = await list.list(directory)
  assert.equal(rows[0].name, label)
  assert.equal(rows[0].messageCount, 3)
  await noSpace(directory, oldest)
  const plan = planSessionCascade({ runs: [], films: [], anchors: [], shots: [] }, rows[0].file)
  assert.equal(plan.activeFilm, false)
  assert.equal((await list.list(directory)).length, 2050)
  const staged = stageSessionDeletion(root, cwd, rows[0].file, plan)
  assert.equal(staged.length, 1)
  await removeStagedDeletion(staged)
  await assert.rejects(files.readFile(oldest), { code: 'ENOENT' })
  assert.equal((await list.list(directory)).length, 2049)
  coldRead(cwd, 2049, true)
  console.log('Unreferenced uploaded memo after deleting its session:', await fs.stat(join(cwd, 'assets', 'memo.txt')).then(() => 'still present (cleanup gap)', () => 'removed'))
}

if (process.argv[2] === 'read') {
  await resume(process.argv[3], Number(process.argv[4]), process.argv[5] === 'true')
} else {
  const base = await fs.mkdtemp(fileURLToPath(new URL('../../.local/check-history-', import.meta.url)))
  try { await run(base) } finally { await fs.rm(base, { recursive:true, force:true }) }
}
