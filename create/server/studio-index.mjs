import { failure } from './studio-account.mjs'

export const receiptLifetime = 30 * 60_000
const accountLimit = 1000
const totalLimit = 10_000
const fields = ['id', 'model', 'kind', 'amount', 'fingerprint', 'status', 'createdAt',
  'seconds', 'ratio', 'keyId', 'upstream', 'expiresAt']
const minimal = task => Object.fromEntries(fields.filter(key => Object.hasOwn(task, key)).map(key => [key, task[key]]))

// A handler owns these short-lived receipts. Never evict unexpired receipts:
// losing duplicate protection could turn a retry into another paid submission.
export function createIndex(now = Date.now) {
  const accounts = new Map()
  const locks = new Map()

  function live(tasks) {
    const current = now()
    return tasks.filter(task => Date.parse(task.createdAt) + receiptLifetime > current)
      .map(task => task.status === 'succeeded' && Date.parse(task.expiresAt) <= current
        ? { ...task, status: 'expired' } : task)
  }

  function cleanup() {
    for (const [owner, tasks] of accounts) {
      const receipts = live(tasks)
      if (receipts.length) accounts.set(owner, receipts)
      else accounts.delete(owner)
    }
  }

  async function update(owner, action) {
    cleanup()
    const tasks = (accounts.get(owner) ?? []).map(minimal)
    const result = await action(tasks)
    cleanup()
    const receipts = live(tasks).map(minimal)
    const count = [...accounts.values()].reduce((sum, entries) => sum + entries.length, 0)
    if (receipts.length > accountLimit || count - (accounts.get(owner)?.length ?? 0) + receipts.length > totalLimit) {
      throw failure(503, 'UNAVAILABLE')
    }
    if (receipts.length) accounts.set(owner, receipts)
    else accounts.delete(owner)
    return result
  }

  function run(owner, action) {
    const previous = locks.get(owner) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(() => update(owner, action))
    locks.set(owner, current)
    return current.finally(() => {
      if (locks.get(owner) === current) locks.delete(owner)
    })
  }

  return { run, cleanup }
}
