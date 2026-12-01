import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const js = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8')

test('弹窗打开时压入 history 哨兵，安卓返回键才有可回退的历史', () => {
  assert.match(js, /history\.pushState\(\{[^}]*kanbanSheet:/, 'standalone 下没有哨兵，返回键会直接退出应用')
  assert.match(js, /addEventListener\('popstate'/, '需监听返回键触发的 popstate')
})

test('返回键只关闭最上层弹窗，主页面保持不动', () => {
  assert.match(js, /ui\.stack\.length\s*=\s*sheetDepth/, '按返回应把弹层栈裁剪到 history 记录的深度')
  const pop = js.match(/addEventListener\('popstate'[\s\S]{0,600}?\n\}\)/)?.[0] || ''
  assert.match(pop, /paintLayer\(\)/, '返回键只重绘弹层，不应跳转或退出页面')
})

test('主动关闭弹层或清空栈时同步回退 history，避免残留哨兵', () => {
  assert.match(js, /function syncHistory\(/, '需要统一的 history 同步函数')
  assert.match(js, /history\.go\(delta\)/, '栈变少时要把多余哨兵一次退回')
  const layer = js.match(/function paintLayer\(\)[\s\S]*?\n\}/)?.[0] || ''
  assert.match(layer, /syncHistory\(\)/, '所有直接改 ui.stack 的路径都要经过同步')
})
