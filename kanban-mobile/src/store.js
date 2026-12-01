import { applyOp, demoSnapshot, emptySnapshot, uid } from './model.js'

const KEY = 'kanban-mobile-v1'
const POLL = 60 * 1000

export const store = {
  snapshot: emptySnapshot(),
  queue: [],
  syncError: '',
  syncing: false,
  lastSyncAt: '',
  settings: { base: '', token: '', demo: false },
  ui: { projectId: '', listId: '', filter: { priority: '', tagId: '', done: '' }, sort: { key: 'manual', dir: 'desc' } },
}

let listener = null
let retryTimer = null
let retryDelay = 3000
let syncTimer = null
let pendingSync = null

export function onChange(fn) {
  listener = fn
}

function emit() {
  if (listener) listener()
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      version: 1,
      snapshot: store.snapshot,
      queue: store.queue,
      settings: store.settings,
      ui: store.ui,
      lastSyncAt: store.lastSyncAt,
    }))
  } catch (err) {
    console.warn('本地保存失败', err)
  }
}

function load() {
  let saved = null
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch {
    saved = null
  }
  if (saved && saved.snapshot && Array.isArray(saved.snapshot.projects)) {
    store.snapshot = saved.snapshot
    store.queue = Array.isArray(saved.queue) ? saved.queue : []
    store.settings = { base: '', token: '', demo: false, ...(saved.settings || {}) }
    store.ui = {
      projectId: '',
      listId: '',
      filter: { priority: '', tagId: '', done: '' },
      sort: { key: 'manual', dir: 'desc' },
      ...(saved.ui || {}),
    }
    store.lastSyncAt = saved.lastSyncAt || ''
    return true
  }
  return false
}

export function init() {
  if (load()) {
    normalize()
    return
  }
  store.snapshot = demoSnapshot()
  store.settings.demo = true
  store.ui.projectId = 'p-work'
  store.ui.listId = 'l-todo'
  normalize()
  persist()
}

function normalize() {
  for (const key of ['projects', 'lists', 'cards', 'subtasks', 'tags', 'cardTags', 'comments', 'images']) {
    if (!Array.isArray(store.snapshot[key])) store.snapshot[key] = []
  }
  if (!store.ui.filter) store.ui.filter = { priority: '', tagId: '', done: '' }
  if (!store.ui.sort) store.ui.sort = { key: 'manual', dir: 'desc' }
  const projects = store.snapshot.projects.slice().sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  if (projects.length && !projects.some((project) => project.id === store.ui.projectId)) {
    store.ui.projectId = projects[0].id
    store.ui.listId = ''
  }
  if (!projects.length) {
    store.ui.projectId = ''
    store.ui.listId = ''
    return
  }
  const lists = store.snapshot.lists
    .filter((list) => list.projectId === store.ui.projectId && !list.hidden)
    .sort((a, b) => a.position - b.position)
  if (lists.length && !lists.some((list) => list.id === store.ui.listId)) store.ui.listId = lists[0].id
  if (!lists.length) store.ui.listId = ''
}

export function act(op) {
  store.snapshot = applyOp(store.snapshot, op)
  store.queue.push(op)
  persist()
  emit()
  queueSync()
}

export function setUi(patch) {
  Object.assign(store.ui, patch)
  persist()
  emit()
}

// 滑动切列专用：只更新当前列并持久化，不触发全量重绘。
// 因为所有列已在 DOM 里，切换只需 CSS transform 过渡；一旦重绘，
// track 节点被替换，过渡动画会被吞掉，看起来就是生硬跳变。
export function selectList(listId) {
  if (!listId || store.ui.listId === listId) return
  store.ui.listId = listId
  persist()
}

export function activeList() {
  return store.snapshot.lists.find((list) => list.id === store.ui.listId) || null
}

export function queueSync(delay = 600) {
  if (pendingSync) clearTimeout(pendingSync)
  pendingSync = setTimeout(() => {
    pendingSync = null
    void sync()
  }, delay)
}

function baseUrl() {
  return String(store.settings.base || '').trim().replace(/\/+$/, '')
}

export function connected() {
  return Boolean(baseUrl() && store.settings.token)
}

async function request(path, options = {}) {
  const headers = { authorization: 'Bearer ' + store.settings.token, ...(options.headers || {}) }
  return fetch(baseUrl() + path, { ...options, headers })
}

export async function sync() {
  if (store.syncing || !connected()) return
  store.syncing = true
  emit()
  try {
    if (store.queue.length) {
      const batch = store.queue.slice()
      const res = await request('/api/ops', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops: batch }),
      })
      if (res.status === 401) throw new Error('auth')
      if (!res.ok) {
        // 服务端明确判定操作非法（bad_op），重试永远不会成功。
        // 逐个重放把坏 op 隔离出来丢掉，其余照常保留，避免坏 op 卡住整条队列。
        if (res.status === 400) {
          // 批量接口是事务：整批没写入。逐个重放，好的应用、坏的丢弃，
          // 最后整批出队，避免坏 op 卡住队列，也避免好 op 被重复提交。
          for (const op of batch) {
            const one = await request('/api/ops', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ops: [op] }),
            })
            if (one.status === 401) throw new Error('auth')
          }
          const sent = new Set(batch.map((op) => op.id))
          store.queue = store.queue.filter((op) => !sent.has(op.id))
          persist()
        } else {
          throw new Error('ops')
        }
      } else {
        const sent = new Set(batch.map((op) => op.id))
        store.queue = store.queue.filter((op) => !sent.has(op.id))
        persist()
      }
    }
    if (store.queue.length === 0) {
      const res = await request('/api/snapshot')
      if (!res.ok) throw new Error(res.status === 401 ? 'auth' : 'snapshot')
      const snapshot = await res.json()
      if (!Array.isArray(snapshot.projects)) throw new Error('shape')
      if (store.queue.length === 0) {
        store.snapshot = snapshot
        store.syncError = ''
        store.lastSyncAt = new Date().toISOString()
        normalize()
        persist()
      }
    }
    retryDelay = 3000
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
  } catch (err) {
    const auth = err && err.message === 'auth'
    store.syncError = auth ? 'token 不对，改动还在本地' : '连不上服务器，改动还在本地'
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = setTimeout(() => {
      retryTimer = null
      void sync()
    }, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 60000)
  } finally {
    store.syncing = false
    emit()
  }
}

export function start() {
  init()
  if (connected()) void sync()
  if (syncTimer) clearInterval(syncTimer)
  syncTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void sync()
  }, POLL)
  window.addEventListener('online', () => void sync())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync()
  })
}

export async function saveConnection(base, token) {
  const nextBase = String(base || '').trim().replace(/\/+$/, '')
  const nextToken = String(token || '').trim()
  if (!nextBase || !nextToken) throw new Error('服务器地址和 token 都要填')
  const res = await fetch(nextBase + '/api/snapshot', {
    headers: { authorization: 'Bearer ' + nextToken },
  }).catch(() => { throw new Error('连不上这个地址') })
  if (res.status === 401) throw new Error('token 不对')
  if (!res.ok) throw new Error('服务器返回 ' + res.status)
  const snapshot = await res.json()
  if (!Array.isArray(snapshot.projects)) throw new Error('这个地址不像看板服务')
  store.settings = { base: nextBase, token: nextToken, demo: false }
  store.snapshot = snapshot
  store.queue = []
  store.syncError = ''
  store.lastSyncAt = new Date().toISOString()
  normalize()
  persist()
  emit()
}

export async function backupNow() {
  if (!connected()) throw new Error('先连上服务器')
  const res = await request('/api/backup', { method: 'POST' }).catch(() => { throw new Error('连不上服务器') })
  if (res.status === 400) throw new Error('服务器没配置备份邮箱')
  if (!res.ok) throw new Error('备份失败')
  return true
}

export async function importBackup(file) {
  if (!connected()) throw new Error('先连上服务器')
  const buffer = await file.arrayBuffer()
  const res = await request('/api/import', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: buffer,
  }).catch(() => { throw new Error('连不上服务器') })
  if (!res.ok) throw new Error('这个文件不是看板备份')
  const snapshot = await res.json()
  store.snapshot = snapshot
  store.queue = []
  store.syncError = ''
  store.lastSyncAt = new Date().toISOString()
  normalize()
  persist()
  emit()
}

export function clearDemo() {
  store.snapshot = emptySnapshot()
  store.queue = []
  store.settings.demo = false
  store.ui.projectId = ''
  store.ui.listId = ''
  persist()
  emit()
}

export function hasDemoData() {
  return store.settings.demo
}

export function createProject(name) {
  const projectId = uid()
  act({ id: uid(), type: 'project.create', payload: { id: projectId, name } })
  setUi({ projectId, listId: '' })
  return projectId
}

export function createList(name) {
  const projectId = store.ui.projectId
  if (!projectId) return null
  const listId = uid()
  act({ id: uid(), type: 'list.create', payload: { id: listId, projectId, name } })
  setUi({ listId })
  return listId
}

export function createCard(title, listId) {
  const target = listId || store.ui.listId
  if (!target || !String(title).trim()) return null
  const cardId = uid()
  act({
    id: uid(),
    type: 'card.create',
    payload: { id: cardId, listId: target, title: String(title).trim(), createdAt: new Date().toISOString() },
  })
  return cardId
}

export function syncState() {
  if (store.syncing) return 'syncing'
  if (store.syncError) return 'error'
  if (!connected()) return 'local'
  return 'ok'
}
