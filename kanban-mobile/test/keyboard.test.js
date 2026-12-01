import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const js = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8')
const css = fs.readFileSync(path.join(here, '..', 'src', 'styles.css'), 'utf8')

test('弹层内所有 focus 都禁止浏览器自动滚动定位', () => {
  const calls = [...js.matchAll(/\.focus\(([^)]*)\)/g)].map((m) => m[1].trim())
  assert.ok(calls.length >= 2, '应能找到聚焦调用')
  for (const arg of calls) {
    assert.match(arg, /preventScroll:\s*true/, `focus 必须带 preventScroll:true，实际 .focus(${arg})`)
  }
  assert.doesNotMatch(js, /preventScroll:\s*false/, '显式允许自动滚动会带来输入框的二次位移')
})

test('聚焦等滑入动画播完才触发，避免键盘与 sheet-in 抢跑叠加', () => {
  assert.doesNotMatch(js, /setTimeout\(\(\) => target\.focus/, '固定 60ms 抢在动画中聚焦是二次调整的根源')
  assert.match(js, /function focusSettled\(/, '需要统一的延迟聚焦入口')
  const layer = js.match(/function paintLayer\(\)[\s\S]*?\n\}/)?.[0] || ''
  assert.match(layer, /focusSettled\(/, 'paintLayer 应走统一聚焦入口，而不是自己 setTimeout')
  const settled = js.match(/function focusSettled\([\s\S]*?\n\}/)?.[0] || ''
  assert.match(settled, /animationend/, '应等 sheet-in 动画播完再弹键盘')
  assert.match(settled, /prefersReduced\(\)/, '减少动效时不应等待动画')
  assert.match(settled, /setTimeout/, '动画事件缺失时需有兜底，否则输入框永远不聚焦')
  assert.match(settled, /focusQuiet\(/, '聚焦必须走禁止自动滚动的统一入口')
  assert.match(js, /function focusQuiet\([\s\S]*?preventScroll:\s*true/, '统一入口本身必须 preventScroll:true')
})

test('滚动不再改写 --kb，去掉抖动反馈环', () => {
  assert.doesNotMatch(js, /visualViewport\.addEventListener\('scroll'/,
    'scroll 会形成「滚动 → --kb 变化 → 布局变化 → 再滚动」的反馈环')
  assert.match(js, /visualViewport\.addEventListener\('resize', syncKeyboard\)/, '仍需响应键盘尺寸变化')
})

test('键盘高度用 rAF 合并且值未变化不写 DOM', () => {
  const sync = js.match(/function syncKeyboard\(\)[\s\S]*?\n\}/)?.[0] || ''
  assert.match(sync, /requestAnimationFrame/, '键盘动画期间 resize 逐帧触发，需合并同帧写入')
  assert.match(sync, /kbRaf/, '同一帧只保留一个待执行任务')
  assert.match(sync, /lastKb/, '需要记住上次写入值')
  assert.match(sync, /kb === lastKb/, '值未变化时不重复写 CSS 变量')
})

test('键盘高度只取高度差，不被滚动偏移污染', () => {
  const sync = js.match(/function syncKeyboard\(\)[\s\S]*?\n\}/)?.[0] || ''
  const expr = sync.match(/const kb = ([^\n]+)/)?.[1] || ''
  assert.ok(expr, '应能找到键盘高度计算式')
  assert.doesNotMatch(expr, /offsetTop/, '滚动偏移不是键盘高度，计入它会让弹层随滚动反复上下跳')
})

test('键盘几何仍由 --kb 驱动，且窗口 resize 时同步一次', () => {
  assert.match(css, /\.sheets \{[^}]*bottom: var\(--kb\)/s, '弹层底部仍要跟随键盘')
  assert.match(css, /max-height: calc\(88dvh - var\(--kb\)\)/, '弹层高度仍要扣掉键盘')
  const winResize = js.match(/window\.addEventListener\('resize'[\s\S]*?\n\}\)/)?.[0] || ''
  assert.match(winResize, /syncKeyboard\(\)/, '横竖屏切换时也应重新同步，避免残留键盘高度')
})
