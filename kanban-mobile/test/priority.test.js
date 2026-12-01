import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoSnapshot } from '../src/model.js'
import { layerHtml } from '../src/render.js'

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

function setPriorityButtons(html) {
  return [...html.matchAll(/<button\b[^>]*data-act="set-priority"[^>]*>/g)].map((m) => m[0])
}

// 详情弹层和长按操作菜单里的优先级按钮，必须携带目标卡片 id，
// 否则点击后 set-priority 读到空 id，写入服务端会因找不到卡片返回 400，
// 前端再把 400 误报成“连不上服务器”。
for (const kind of ['detail', 'actions']) {
  test(`${kind} 弹层的优先级按钮都携带卡片 id`, () => {
    const ui = { stack: [{ kind, cardId: 'c1' }], sheetAnim: false }
    const html = layerHtml(makeStore(), ui)
    const buttons = setPriorityButtons(html)
    assert.ok(buttons.length > 0, '应当渲染出优先级按钮')
    for (const button of buttons) {
      assert.match(button, /data-id="c1"/, `优先级按钮缺少 data-id: ${button}`)
    }
  })
}
