import { test } from 'node:test'
import assert from 'node:assert/strict'
import { store, onChange, selectList } from '../src/store.js'

function installStubs() {
  const mem = new Map()
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  }
}

test('滑动切列更新 listId 但不触发重绘，避免吞掉滑动过渡动画', () => {
  installStubs()
  store.snapshot = {
    revision: 1,
    projects: [{ id: 'p1', name: '项目', position: 0 }],
    lists: [
      { id: 'l1', projectId: 'p1', name: '待办', position: 0, hidden: false },
      { id: 'l2', projectId: 'p1', name: '进行中', position: 1, hidden: false },
    ],
    cards: [], subtasks: [], tags: [], cardTags: [], comments: [], images: [],
  }
  store.ui = {
    projectId: 'p1', listId: 'l1',
    filter: { priority: '', tagId: '', done: '' },
    sort: { key: 'manual', dir: 'desc' },
  }

  let paints = 0
  onChange(() => { paints += 1 })

  selectList('l2')
  assert.equal(store.ui.listId, 'l2', 'listId 应更新')
  assert.equal(paints, 0, '切列不应触发全量重绘，否则 track 被重建、过渡动画被吞')

  // 重复选择同一列也不应触发重绘
  selectList('l2')
  assert.equal(paints, 0)
})
