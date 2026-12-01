import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as model from '../src/model.js'
import { boardHtml, layerHtml } from '../src/render.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')

function makeStore() {
  const counts = [4, 2, 3, 5, 1, 2, 0, 3]
  const dones = [1, 1, 2, 5, 0, 1, 0, 3]
  const lists = counts.map((_, i) => ({
    id: `l${i}`, projectId: 'p1', name: `列表${i}`, position: i, hidden: false,
  }))
  const cards = []
  counts.forEach((count, li) => {
    for (let k = 0; k < count; k += 1) {
      cards.push({
        id: `c${li}-${k}`, listId: `l${li}`, title: `卡片 ${li}-${k}`,
        done: k < dones[li], priority: 'normal', position: k,
        dueAt: '', createdAt: '', updatedAt: '',
      })
    }
  })
  return {
    snapshot: {
      revision: 1,
      projects: [{ id: 'p1', name: '项目', position: 0 }],
      lists,
      cards,
      subtasks: [], tags: [], cardTags: [], comments: [], images: [],
    },
    ui: {
      projectId: 'p1', listId: 'l1',
      filter: { priority: '', tagId: '', done: '' },
      sort: { key: 'manual', dir: 'desc' },
    },
    syncError: '',
  }
}

test('概览统计不受筛选影响，返回每列真实总量与完成量', () => {
  const store = makeStore()
  store.ui.filter = { priority: 'urgent', tagId: '', done: 'no' }
  const stats = model.overviewStats(store.snapshot, store.ui)
  assert.equal(stats.rows.length, 8, '8 列都要出现在概览里')
  assert.equal(stats.rows[0].total, 4, '筛选打开时仍应统计全部卡片')
  assert.equal(stats.rows[0].done, 1)
  assert.equal(stats.rows[6].total, 0, '空列也要占位')
  assert.equal(stats.max, 5, '归一化基准是最大列')
  assert.equal(stats.totalCards, 20)
})

test('8 列时概览条输出全部段与共享指示器，不再依赖横向 chips', () => {
  const html = boardHtml(makeStore(), null)
  assert.equal((html.match(/class="seg[ "]/g) || []).length, 8, '一屏应能呈现全部 8 段')
  assert.match(html, /class="overview-indicator"/, '选中态应由共享指示器位移承担')
  assert.match(html, /data-act="overview-sheet"/, '应提供总览面板入口')
  assert.doesNotMatch(html, /id="chips"/, '旧的横向 chips 应被替换')
  assert.match(html, /id="overview-name"/, '应有常驻的当前列标题')
})

test('概览段提供名称与数量的无障碍标签和当前态标记', () => {
  const html = boardHtml(makeStore(), null)
  assert.match(html, /aria-label="[^"]*列表0[^"]*4 张[^"]*"/, '段要可读出名称和数量，不只靠颜色')
  assert.match(html, /aria-current="true"/, '当前列需有无障碍状态标记')
  assert.match(html, /data-index="0"/, '段需带位置索引供动画定位')
})

test('总览面板展示每列完成进度与当前列标记', () => {
  const ui = { stack: [{ kind: 'overview-sheet' }], sheetAnim: false }
  const html = layerHtml(makeStore(), ui)
  assert.equal((html.match(/class="ov-row/g) || []).length, 8, '8 列都要有总览行')
  assert.match(html, /class="ov-track"/, '每行要有完成进度条')
  assert.match(html, /class="ov-now"/, '当前列要有文字标记，不只靠背景色')
  assert.match(html, /data-act="overview-pick"/, '点击总览行应能直达该列')
})

test('切列统一走 animateToList，跟手视差与 track 共用同一条曲线', () => {
  const js = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8')
  assert.match(js, /function animateToList\(/, '点击段、手势、总览跳转必须共用同一动画函数')
  assert.match(js, /cubicBezier\(\.32,\.72,0,1\)/, 'JS 滚动插值需与 CSS 过渡使用同一 easing')
  assert.match(js, /overview-indicator/, '跟手阶段也要移动共享指示器')
  const pick = js.match(/case 'pick-list':\s*\{[\s\S]{0,240}?\}/)?.[0] || ''
  assert.doesNotMatch(pick, /\bpaint\(\)/, '切列不能全量重绘，否则 track 被重建、过渡被吞')
})

test('概览条满足 44px 命中区、reduced-motion 与指示器过渡规格', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8')
  assert.match(css, /\.seg::after\s*\{[^}]*height:\s*44px/, '窄段要用透明伪元素把触摸目标扩到 44px')
  assert.match(css, /prefers-reduced-motion:\s*reduce/, '需尊重系统减少动效设置')
  assert.match(css, /\.overview-indicator\s*\{[^}]*transform 240ms cubic-bezier\(\.32,\.72,0,1\)/, '指示器与 track 同曲线同时长')
})
