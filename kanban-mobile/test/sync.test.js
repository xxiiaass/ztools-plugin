import { test } from 'node:test'
import assert from 'node:assert/strict'
import { store, sync } from '../src/store.js'

const EMPTY = {
  revision: 1,
  projects: [], lists: [], cards: [], subtasks: [], tags: [], cardTags: [], comments: [], images: [],
}

function installStubs({ rejected = () => false } = {}) {
  const mem = new Map()
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  }
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    if (u.endsWith('/api/ops')) {
      const ops = JSON.parse(opts.body || '{}').ops || []
      if (ops.some(rejected)) return { ok: false, status: 400, json: async () => ({ error: 'bad_op' }) }
      return { ok: true, status: 200, json: async () => ({ revision: 1 }) }
    }
    if (u.endsWith('/api/snapshot')) return { ok: true, status: 200, json: async () => EMPTY }
    throw new Error('unexpected ' + u)
  }
  const timers = []
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length }
  globalThis.clearTimeout = () => {}
  return {
    timers,
    restore() {
      globalThis.setTimeout = realSetTimeout
      globalThis.clearTimeout = realClearTimeout
    },
  }
}

function reset() {
  store.settings = { base: 'http://x', token: 't', demo: false }
  store.snapshot = structuredClone(EMPTY)
  store.queue = []
  store.syncError = ''
  store.syncing = false
}

const badOp = { id: 'bad-1', type: 'card.patch', payload: { id: '', priority: 'high' } }
const goodOp = { id: 'good-1', type: 'project.create', payload: { id: 'p1', name: '项目' } }

test('服务端明确拒绝坏 op 时，逐个隔离并丢弃坏 op，其余照常同步且不重试', async () => {
  const stubs = installStubs({
    rejected: (op) => op.type === 'card.patch' && !op.payload?.id,
  })
  try {
    reset()
    store.queue = [badOp, goodOp]
    await sync()
    assert.equal(store.queue.length, 0, '坏 op 和成功 op 都应出队')
    assert.equal(store.syncError, '', '不应停留在断联提示')
    assert.equal(stubs.timers.length, 0, '不应安排重试定时器')
  } finally {
    stubs.restore()
  }
})

test('临时网络错误仍保留队列并安排重试', async () => {
  const stubs = installStubs()
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('network down') }
  try {
    reset()
    store.queue = [goodOp]
    await sync()
    assert.equal(store.queue.length, 1, '网络错误不应丢本地改动')
    assert.match(store.syncError, /连不上服务器/)
    assert.equal(stubs.timers.length, 1, '应安排一次重试')
  } finally {
    globalThis.fetch = realFetch
    stubs.restore()
  }
})
