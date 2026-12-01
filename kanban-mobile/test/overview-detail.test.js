import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as model from '../src/model.js'
import { layerHtml } from '../src/render.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8')

function makeStore() {
  // l0: 5 张（未完成 3，其中未完成紧急 1 + 未完成高优 1；另 1 张紧急已完成，不该计入风险）
  // l1: 3 张（未完成 1，无未完成高优；含 1 张已完成高优）
  const cards = [
    { id: 'a0', listId: 'l0', done: false, priority: 'urgent' },
    { id: 'a1', listId: 'l0', done: false, priority: 'high' },
    { id: 'a2', listId: 'l0', done: false, priority: 'normal' },
    { id: 'a3', listId: 'l0', done: true, priority: 'urgent' },
    { id: 'a4', listId: 'l0', done: true, priority: 'normal' },
    { id: 'b0', listId: 'l1', done: false, priority: 'low' },
    { id: 'b1', listId: 'l1', done: true, priority: 'high' },
    { id: 'b2', listId: 'l1', done: true, priority: 'normal' },
  ].map((c) => ({ ...c, title: c.id, position: 0, dueAt: '', createdAt: '', updatedAt: '' }))
  return {
    snapshot: {
      revision: 1,
      projects: [{ id: 'p1', name: '项目', position: 0 }],
      lists: [
        { id: 'l0', projectId: 'p1', name: '流量平台迁移', position: 0, hidden: false },
        { id: 'l1', projectId: 'p1', name: '日常任务', position: 1, hidden: false },
      ],
      cards, subtasks: [], tags: [], cardTags: [], comments: [], images: [],
    },
    ui: {
      projectId: 'p1', listId: 'l0',
      filter: { priority: '', tagId: '', done: '' },
      sort: { key: 'manual', dir: 'desc' },
    },
    syncError: '',
  }
}

function sheet(store = makeStore()) {
  return layerHtml(store, { stack: [{ kind: 'overview-sheet' }], sheetAnim: false })
}

test('概览统计给出未完成数与「未完成的高优/紧急」数', () => {
  const stats = model.overviewStats(makeStore().snapshot, makeStore().ui)
  assert.deepEqual(
    { total: stats.rows[0].total, done: stats.rows[0].done, unfinished: stats.rows[0].unfinished, hot: stats.rows[0].hot },
    { total: 5, done: 2, unfinished: 3, hot: 2 },
    '已完成的高优/紧急不算风险，只统计还没做的',
  )
  assert.deepEqual(
    { unfinished: stats.rows[1].unfinished, hot: stats.rows[1].hot },
    { unfinished: 1, hot: 0 },
    '没有未完成高优的列 hot 应为 0',
  )
})

test('概览统计给出全局汇总，且不受筛选影响', () => {
  const store = makeStore()
  store.ui.filter = { priority: 'low', tagId: '', done: 'no' }
  const stats = model.overviewStats(store.snapshot, store.ui)
  assert.equal(stats.totalCards, 8)
  assert.equal(stats.doneCards, 4)
  assert.equal(stats.unfinishedCards, 4)
  assert.equal(stats.hotCards, 2)
})

test('总览行不再重复显示卡片总数', () => {
  const html = sheet()
  assert.doesNotMatch(html, /class="ov-total"/, '「N 张」与「完成 d/t」的分母重复，应移除')
  assert.match(html, /完成 2\/5/, '完成比仍要保留，作为进度条的数字说明')
})

test('总览行把「未完成」作为主指标，并标出紧急高优', () => {
  const html = sheet()
  assert.match(html, /class="ov-left[^"]*">未完成 3/, '未完成数应是每行最醒目的行动指标')
  assert.match(html, /class="ov-hot"[^>]*>[\s\S]{0,80}紧急高优 2/, '有风险的列要标出未完成的高优/紧急数')
  assert.equal((html.match(/class="ov-hot"/g) || []).length, 1, '没有风险的列不显示空标记，避免噪音')
  assert.match(html, /全部完成|未完成 1/, '第二列仍要给出未完成状态')
})

test('总览面板提供全局汇总条', () => {
  const html = sheet()
  assert.match(html, /class="ov-summary"/, '顶部应有整体情况的汇总')
  assert.match(html, /未完成<\/span>/, '汇总需含未完成')
  assert.match(html, /紧急高优<\/span>/, '汇总需含紧急高优')
  assert.match(html, /完成率<\/span>/, '汇总需含完成率')
  assert.match(html, />50%</, '4/8 完成的完成率应为 50%')
})

test('总览行的无障碍标签包含未完成与风险信息', () => {
  const html = sheet()
  assert.match(html, /aria-label="[^"]*未完成 3[^"]*紧急高优 2[^"]*"/,
    '信息拆成两行后，读屏需要一次读出完整状态')
})

test('样式用两行网格承载新信息，风险用危险色', () => {
  assert.match(css, /\.ov-row\s*\{[^}]*grid-template-areas/, '名称和主指标一行、进度与风险一行')
  assert.match(css, /\.ov-hot\s*\{[^}]*var\(--danger\)/, '紧急高优要用危险色，不能只靠文字')
  assert.match(css, /\.ov-summary\s*\{/, '汇总条需要有独立样式')
})
