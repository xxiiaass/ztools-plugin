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

function rowHtml(html) {
  return [...html.matchAll(/<button class="ov-row[\s\S]*?<\/button>/g)].map((m) => m[0])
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

test('语义只在表头定义一次，并同时给出全局数字', () => {
  const html = sheet()
  assert.match(html, /class="ov-head"/, '需要一次性表头定义各列语义')
  const head = html.match(/<div class="ov-head">[\s\S]*?<\/div>/)?.[0] || ''
  assert.match(head, /待办 <b>4<\/b>/, '表头给出全局未完成数')
  assert.match(head, /完成 <b>50%<\/b>/, '表头给出全局完成率')
  assert.match(head, /紧急 <b>2<\/b>/, '表头给出全局紧急高优数')
  assert.equal((head.match(/待办|完成|紧急/g) || []).length, 3, '三个语义标签各只出现一次')
})

test('行内去掉所有指标说明文字，只留固定位置的数字', () => {
  const html = sheet()
  const rows = rowHtml(html)
  assert.equal(rows.length, 2)
  for (const row of rows) {
    const visible = row.replace(/aria-label="[^"]*"/, '')
    assert.doesNotMatch(visible, /未完成|紧急高优|完成 \d|\d+ 张/,
      '每行重复「未完成/完成/紧急高优」等说明文字太啰嗦，应只留数字')
  }
  assert.doesNotMatch(html, /class="ov-total"/, '旧的总数列应移除')
  assert.doesNotMatch(html, /class="ov-summary"/, '旧的 4 格汇总卡片应换成紧凑表头')
})

test('三个数字槽按固定顺序承载未完成 / 完成比 / 紧急数', () => {
  const rows = rowHtml(sheet())
  assert.match(rows[0], /class="ov-n1">3</, '第 1 槽恒为未完成数')
  assert.match(rows[0], /class="ov-n2">2\/5</, '第 2 槽恒为完成/总数')
  assert.match(rows[0], /class="ov-n3 hot"><i><\/i>2</, '第 3 槽为紧急高优数，带危险色圆点')
  assert.match(rows[1], /class="ov-n1">1</, '第二列同样按固定顺序')
  assert.match(rows[1], /class="ov-n2">2\/3</)
  assert.match(rows[1], /class="ov-n3">·</, '为 0 时用弱占位，不显示空标签')
})

test('细进度条保留，作为完成比例的视觉编码', () => {
  const rows = rowHtml(sheet())
  assert.match(rows[0], /class="ov-track"><i style="width:40%">/, '5 张完成 2 张应为 40%')
  assert.match(css, /\.ov-track\s*\{[^}]*height:\s*3px/, '进度条改成细线，不再占一行文字高度')
})

test('无障碍标签仍完整，读屏不受紧凑布局影响', () => {
  const html = sheet()
  assert.match(html, /aria-label="[^"]*未完成 3[^"]*紧急高优 2[^"]*完成 2\/5[^"]*"/,
    '视觉靠位置规律，读屏仍需一次读出完整状态')
})

test('表头与行共用同一套列宽，风险槽用危险色', () => {
  assert.match(css, /\.ov-head, \.ov-row\s*\{[^}]*grid-template-columns/,
    '表头与数据行必须严格对齐，规律才成立')
  assert.match(css, /\.ov-n3\.hot\s*\{[^}]*var\(--danger\)/, '紧急数用危险色，不只靠位置')
  assert.match(css, /\.ov-n1\s*\{[^}]*font-weight:\s*600/, '第 1 槽加重，作为主指标')
})
