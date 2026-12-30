import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

async function replace(file, bytes) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600, flush: true })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

// One server process owns this volume. All read/modify/write operations for
// an account, including expiry, use the same queue. Different users never wait
// for one another. Jobs without receipts never become fresh submissions.
export function createIndex(root, now) {
  const directory = join(root, 'tasks')
  const locks = new Map()
  const image = (owner, id) => join(directory, owner + '-' + id + '.image')

  async function update(owner, action, sweep = false) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const index = join(directory, owner + '.json')
    let original = '[]'
    try { original = await readFile(index, 'utf8') }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    const tasks = JSON.parse(original)
    if (!Array.isArray(tasks) || tasks.length > 50) throw Error()
    const expired = []
    for (const task of tasks) {
      if (typeof task?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(task.id)) throw Error()
      if (task.expiresAt && Date.parse(task.expiresAt) <= now() && task.status === 'succeeded') {
        task.status = 'expired'
        expired.push(task)
      }
    }
    const result = await action(tasks)
    const evicted = tasks.splice(50)
    const contents = JSON.stringify(tasks)
    if (contents !== original) await replace(index, contents)
    for (const task of [...evicted, ...expired]) {
      if (task.kind === 'image') await rm(image(owner, task.id), { force: true })
    }
    if (sweep) {
      const keep = new Set(tasks.filter(t => t.kind === 'image' && t.status === 'succeeded').map(t => image(owner, t.id)))
      for (const file of sweep) {
        if (!keep.has(file)) await rm(file, { force: true })
      }
    }
    return result
  }

  function run(owner, action, sweep) {
    const previous = locks.get(owner) || Promise.resolve()
    const current = previous.catch(() => {}).then(() => update(owner, action, sweep))
    locks.set(owner, current)
    return current.finally(() => {
      if (locks.get(owner) === current) locks.delete(owner)
    })
  }

  async function cleanup() {
    const files = await readdir(directory).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const accounts = new Map()
    for (const file of files) {
      const match = /^(\d+)(?:\.json|-[0-9a-f-]{36}\.image)(?:\.[0-9a-f-]{36}\.tmp)?$/.exec(file)
      if (!match) continue
      const id = Number(match[1])
      if (!Number.isSafeInteger(id) || id < 1 || String(id) !== match[1]) continue
      if (!accounts.has(id)) accounts.set(id, [])
      if (!file.endsWith('.json')) accounts.get(id).push(join(directory, file))
    }
    for (const [owner, files] of accounts) {
      // One damaged index must not prevent other users' files from expiring.
      try { await run(owner, () => {}, files) }
      catch { console.warn('Studio index cleanup failed. Will retry on the next sweep.') }
    }
  }

  return {
    run, cleanup,
    writeImage: (owner, id, bytes) => replace(image(owner, id), bytes),
    readImage: (owner, id) => readFile(image(owner, id))
  }
}
