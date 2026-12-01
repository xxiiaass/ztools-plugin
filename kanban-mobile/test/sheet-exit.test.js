import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const js = fs.readFileSync(path.join(here, '..', 'src', 'app.js'), 'utf8')

test('松手不再瞬间清空 transform，未达阈值也有过渡回弹', () => {
  assert.doesNotMatch(js, /el\.style\.transform = ''/, '清空 inline transform 会让弹层瞬间跳回原点')
  assert.doesNotMatch(js, /backdrop\.style\.opacity = ''/, '清空 backdrop 透明度会瞬间闪回')
  assert.match(js, /function snapSheetBack\(/, '需要回弹函数')
  assert.match(js, /function sheetMotion\(/, '需要统一的过渡设置')
  const snap = js.match(/function snapSheetBack\(\)[\s\S]{0,600}?\n\}/)?.[0] || ''
  assert.match(snap, /translateY\(0\)/, '回弹目标应回到 0')
  assert.match(snap, /SWIPE_MS/, '回弹需与打开/切列共用同一时长')
})

test('滑动退出先播滑出动画，播完才移除弹层', () => {
  assert.match(js, /function dismissSheet\(/, '需要统一的退出动画函数')
  const dismiss = js.match(/function dismissSheet\([\s\S]*?\n\}/)?.[0] || ''
  assert.match(dismiss, /sheetExitTimer = setTimeout/, '必须等动画结束')
  assert.match(dismiss, /onDone\(\)/, '动画结束后才执行真正的关闭')
  assert.match(dismiss, /translateY\(\$\{height\}px\)/, '应滑出到自身高度之外，而非直接删 DOM')
  assert.match(dismiss, /void sheet\.offsetHeight/, '需强制刷新记录过渡起点，否则过渡不生效')
  const end = js.match(/document\.addEventListener\('touchend'[\s\S]{0,1400}?dismissSheet\(closeSheet\)/)
  assert.ok(end, '达阈值应播完动画再 closeSheet')
})

test('backdrop 透明度与弹层位移同步渐隐', () => {
  assert.match(js, /backdrop\.style\.transition = `opacity \$\{SWIPE_MS\}ms \$\{SWIPE_EASE\}`/)
  assert.match(js, /backdrop\.style\.opacity = '0'/)
  assert.match(js, /backdrop\.style\.opacity = '1'/)
})

test('所有退出路径统一走同一动画，动画期间不重建弹层', () => {
  assert.ok((js.match(/dismissSheet\(/g) || []).length >= 5, '手势、返回键、遮罩、关闭、返回按钮应共用退出动画')
  assert.match(js, /addEventListener\('popstate'[\s\S]{0,600}?dismissSheet\(/, 'popstate 也要播退出动画')
  const layer = js.match(/function paintLayer\(\)[\s\S]*?\n\}/)?.[0] || ''
  assert.match(layer, /sheetExiting/, '退出动画期间重建 layer 会打断动画')
})

test('快速甩动按速度判定，并尊重减少动效设置', () => {
  assert.match(js, /velocity/, '仅用「260ms 内拖 40px」判快甩过于生硬')
  const dismiss = js.match(/function dismissSheet\([\s\S]*?\n\}/)?.[0] || ''
  assert.match(dismiss, /prefersReduced\(\)/, '退出动画本身需尊重 reduced-motion')
})
