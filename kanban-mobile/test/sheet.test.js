import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { demoSnapshot } from '../src/model.js'
import { layerHtml } from '../src/render.js'

const here = path.dirname(fileURLToPath(import.meta.url))

function makeStore() {
  return {
    snapshot: demoSnapshot(),
    ui: {
      projectId: 'p-work',
      listId: 'l-todo',
      filter: { priority: '', tagId: '', done: '' },
      sort: { key: 'manual', dir: 'desc' },
    },
    syncError: '',
  }
}

function sheetUi(extra = {}) {
  return { stack: [{ kind: 'detail', cardId: 'c1' }], sheetAnim: false, ...extra }
}

// 改卡片内容会触发多次 emit → paintLayer 用 innerHTML 重建弹层。
// 若 backdrop 每次都重播 fade 动画，用户就会看到背景一闪一闪。
test('重绘已打开的弹层时，背景遮罩不重播淡入动画', () => {
  const first = layerHtml(makeStore(), sheetUi({ backdropFresh: true }))
  assert.match(first, /class="backdrop"/, '首次打开应保留淡入动画')

  const repaint = layerHtml(makeStore(), sheetUi({ backdropFresh: false }))
  assert.match(repaint, /class="backdrop no-anim"/, '重绘时不应重播淡入动画')
})

// 软键盘弹出时 --kb 变大，.sheets 被顶上去；若弹层高度不扣除 --kb，
// 顶部输入框（标题、服务器地址）会被顶出屏幕且滚不回来。
test('弹层高度扣除软键盘高度，键盘弹出时顶部输入框仍在可视区', () => {
  const css = fs.readFileSync(path.join(here, '..', 'src', 'styles.css'), 'utf8')
  const tall = css.match(/\.sheet\.tall\s*\{[^}]*\}/)?.[0] || ''
  assert.match(tall, /calc\([^)]*var\(--kb\)[^)]*\)/, '.sheet.tall 高度必须扣除 --kb')

  const base = css.match(/\.sheet\s*\{[^}]*\}/)?.[0] || ''
  assert.match(base, /calc\([^)]*var\(--kb\)[^)]*\)/, '.sheet 最大高度必须扣除 --kb')
})
