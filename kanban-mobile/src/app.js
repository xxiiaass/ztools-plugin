import {
  store, start, act, setUi, selectList, onChange, sync, saveConnection, backupNow,
  importBackup, clearDemo, createProject, createList, createCard,
} from './store.js'
import { boardHtml, layerHtml } from './render.js'
import { buildBoard, uid, timeValue, dayOffset, nextMonday, dueFromLocal } from './model.js'

const boardEl = document.querySelector('#board')
const layerEl = document.querySelector('#layer')
const toastEl = document.querySelector('#toast')

const ui = {
  stack: [],
  sheetAnim: false,
  prompt: null,
  confirm: null,
  dueDraft: null,
  composerText: '',
  commentDraft: '',
  commentImages: [],
  focusSel: '',
  pendingImport: null,
}

let dirty = false
let suppressClicks = 0
let suppressTimer = null

function suppressNextClick(ms = 300) {
  suppressClicks = 1
  clearTimeout(suppressTimer)
  suppressTimer = setTimeout(() => { suppressClicks = 0 }, ms)
}

function isTyping() {
  const el = document.activeElement
  if (!el || el === document.body) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable
}

function captureScrolls() {
  const panes = {}
  document.querySelectorAll('.pane').forEach((pane) => { panes[pane.dataset.list] = pane.scrollTop })
  const overview = document.querySelector('#overview')
  return { panes, overview: overview ? overview.scrollLeft : 0 }
}

function restoreScrolls(saved) {
  document.querySelectorAll('.pane').forEach((pane) => {
    const top = saved.panes[pane.dataset.list]
    if (typeof top === 'number') pane.scrollTop = top
  })
  const overview = document.querySelector('#overview')
  if (overview) overview.scrollLeft = saved.overview || 0
}

function captureFocus() {
  const el = document.activeElement
  if (!el || !el.id) return null
  if (!el.closest('#layer, #board')) return null
  return { id: el.id, start: el.selectionStart, end: el.selectionEnd }
}

function restoreFocus(saved) {
  if (!saved) return
  const el = document.getElementById(saved.id)
  if (!el) return
  el.focus({ preventScroll: true })
  try {
    if (typeof saved.start === 'number' && el.setSelectionRange) el.setSelectionRange(saved.start, saved.end)
  } catch {}
}

// 弹层自己靠 .sheets 的 bottom: var(--kb) 抬到键盘上方，不需要浏览器帮忙滚动。
// focus 默认的「自动滚动到可见」会改变 visualViewport.offsetTop，反过来污染键盘高度，
// 并形成「滚动 → --kb 变化 → 布局变化 → 再滚动」的抖动环。
function focusQuiet(el) {
  if (!el) return
  el.focus({ preventScroll: true })
}

// 等弹层滑入动画播完再聚焦，让「弹层滑入」与「键盘弹起」串行而不是叠加打架。
// 以前在打开后 60ms 就抢着聚焦，此时 sheet-in 才播了约 1/5，键盘弹出会立刻
// 二次调整弹层位置，画面就会一直闪动。
function focusSettled(sel) {
  const el = document.querySelector(sel)
  if (!el) return
  const sheet = el.closest('.sheet')
  let done = false
  const focus = () => {
    if (done) return
    done = true
    if (document.contains(el) && document.activeElement !== el) focusQuiet(el)
  }
  if (!sheet || !sheet.classList.contains('anim') || prefersReduced()) {
    focus()
    return
  }
  const onEnd = (event) => {
    if (event.target !== sheet) return
    sheet.removeEventListener('animationend', onEnd)
    focus()
  }
  sheet.addEventListener('animationend', onEnd)
  // 动画被系统跳过或事件缺失时兜底，保证输入框最终一定聚焦
  setTimeout(focus, 340)
}

function paint() {
  paintBoard()
  paintLayer()
}

function paintBoard() {
  const scrolls = captureScrolls()
  boardEl.innerHTML = boardHtml(store, ui)
  restoreScrolls(scrolls)
  syncOverview()
}

function paintLayer() {
  // 退出动画播放期间重建 layer 会把滑出动画打断成瞬间消失；
  // 动画结束后 onDone 会完整重绘一次。
  if (sheetExiting) return
  const focus = captureFocus()
  // 弹层已经打开时重绘，不要重播遮罩淡入动画，否则背景会一闪一闪
  ui.backdropFresh = !layerEl.querySelector('.backdrop')
  layerEl.innerHTML = layerHtml(store, ui)
  document.body.classList.toggle('locked', ui.stack.length > 0)
  ui.sheetAnim = false
  if (focus) restoreFocus(focus)
  if (ui.focusSel) {
    const sel = ui.focusSel
    ui.focusSel = ''
    focusSettled(sel)
  }
  autoGrowTitles()
  // 无论从哪条路径关掉弹层（点关闭、清空栈、返回键），都要同步 history
  syncHistory()
}

function repaintIfIdle() {
  if (isTyping()) { dirty = true; return }
  paint()
}

onChange(repaintIfIdle)

document.addEventListener('focusout', () => {
  setTimeout(() => {
    if (!dirty || isTyping()) return
    dirty = false
    paint()
  }, 0)
})

function toast(text) {
  toastEl.textContent = text
  toastEl.hidden = false
  requestAnimationFrame(() => toastEl.classList.add('on'))
  clearTimeout(toastEl.timer)
  toastEl.timer = setTimeout(() => {
    toastEl.classList.remove('on')
    setTimeout(() => { toastEl.hidden = true }, 220)
  }, 1900)
}

const SWIPE_MS = 240
const SWIPE_EASE = 'cubic-bezier(.32,.72,0,1)'
let sheetDepth = 0
let expectedPop = 0
let overviewRaf = 0

function prefersReduced() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

let sheetExiting = false
let sheetExitTimer = 0

function sheetParts() {
  return {
    sheet: document.querySelector('.sheet'),
    backdrop: document.querySelector('.backdrop'),
  }
}

// 打开用的是 CSS animation（sheet-in / fade），拖拽和退出改走 transform/opacity
// 过渡，所以先关掉 animation，否则两套动画会打架。
function sheetMotion(on) {
  const { sheet, backdrop } = sheetParts()
  if (sheet) {
    sheet.style.animation = 'none'
    if (on) sheet.style.transition = `transform ${SWIPE_MS}ms ${SWIPE_EASE}`
    else sheet.style.transition = 'none'
  }
  if (backdrop) {
    backdrop.style.animation = 'none'
    if (on) backdrop.style.transition = `opacity ${SWIPE_MS}ms ${SWIPE_EASE}`
    else backdrop.style.transition = 'none'
  }
}

function snapSheetBack() {
  const { sheet, backdrop } = sheetParts()
  if (!sheet) return
  const duration = prefersReduced() ? 0 : SWIPE_MS
  sheetMotion(duration > 0)
  sheet.style.transform = 'translateY(0)'
  if (backdrop) backdrop.style.opacity = '1'
}

// 所有「退出」路径共用：从当前拖拽位置平滑滑出屏幕，backdrop 同步渐隐，
// 动画播完才真正移除/重绘 DOM。打开与退出因此是对称的，不会瞬间闪掉。
function dismissSheet(onDone) {
  const { sheet, backdrop } = sheetParts()
  if (!sheet || prefersReduced()) {
    onDone()
    return
  }
  sheetExiting = true
  sheetMotion(true)
  const height = sheet.getBoundingClientRect().height
  void sheet.offsetHeight
  sheet.style.transform = `translateY(${height}px)`
  if (backdrop) backdrop.style.opacity = '0'
  clearTimeout(sheetExitTimer)
  sheetExitTimer = setTimeout(() => {
    sheetExitTimer = 0
    sheetExiting = false
    onDone()
  }, SWIPE_MS + 30)
}

// 与 CSS 的 cubic-bezier(.32,.72,0,1) 是同一条曲线，
// 这样 JS 插值的概览条滚动和 track 的 CSS 过渡不会各走各的。
function cubicBezier(p1x, p1y, p2x, p2y) {
  const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx
  const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t) => ((ay * t + by) * t + cy) * t
  const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx
  return (x) => {
    let t = x
    for (let i = 0; i < 6; i += 1) {
      const slope = slopeX(t)
      if (Math.abs(slope) < 1e-6) break
      t -= (sampleX(t) - x) / slope
    }
    return sampleY(Math.max(0, Math.min(1, t)))
  }
}
const SWIPE_EASE_FN = cubicBezier(.32,.72,0,1)

// standalone PWA 没有可回退的历史，安卓返回键会直接退出应用。
// 每打开一层弹层压入一条哨兵；返回键只把弹层栈裁掉一层，主页面保持不动。
function syncHistory() {
  if (sheetDepth > ui.stack.length) {
    const delta = ui.stack.length - sheetDepth
    sheetDepth = ui.stack.length
    expectedPop += 1
    try { history.go(delta) } catch { expectedPop -= 1 }
  }
}

window.addEventListener('popstate', (event) => {
  if (expectedPop > 0) { expectedPop -= 1; return }
  const target = Math.max(0, Number(event.state?.kanbanSheet) || 0)
  sheetDepth = Math.min(target, sheetDepth)
  if (ui.stack.length > sheetDepth) {
    ui.stack.length = sheetDepth
    // 逻辑栈立即对齐；视觉上先播滑出动画，动画结束再重绘。
    // 连续返回时只更新栈，等当前动画结束一次重绘到最新状态。
    if (sheetExiting) return
    dismissSheet(() => paintLayer())
  }
})

function overviewGeometry() {
  const segs = document.querySelector('.overview-segs')
  if (!segs) return null
  const first = segs.querySelector('.seg')
  if (!first) return null
  const gap = Number.parseFloat(getComputedStyle(segs).gap) || 3
  const width = first.getBoundingClientRect().width
  return { step: width + gap, width, segs, scroller: segs.closest('.overview') }
}

function setIndicator(index, animate) {
  const g = overviewGeometry()
  const indicator = document.querySelector('.overview-indicator')
  if (!g || !indicator) return
  indicator.style.width = `${g.width}px`
  indicator.style.transition = animate && !prefersReduced() ? `transform ${SWIPE_MS}ms ${SWIPE_EASE}` : 'none'
  indicator.style.transform = `translateX(${index * g.step}px)`
}

function overviewTargetScroll(index) {
  const g = overviewGeometry()
  if (!g || !g.scroller) return 0
  const seg = g.segs.querySelector(`.seg[data-index="${index}"]`)
  if (!seg) return 0
  const raw = seg.offsetLeft - (g.scroller.clientWidth - seg.offsetWidth) / 2
  return Math.max(0, Math.min(raw, g.scroller.scrollWidth - g.scroller.clientWidth))
}

function scrollOverviewTo(index, animate) {
  const g = overviewGeometry()
  if (!g || !g.scroller) return
  const target = overviewTargetScroll(index)
  cancelAnimationFrame(overviewRaf)
  if (!animate || prefersReduced() || Math.abs(g.scroller.scrollLeft - target) < 1) {
    g.scroller.scrollLeft = target
    return
  }
  const from = g.scroller.scrollLeft
  const started = performance.now()
  const tick = (now) => {
    const t = Math.min(1, (now - started) / SWIPE_MS)
    g.scroller.scrollLeft = from + (target - from) * SWIPE_EASE_FN(t)
    if (t < 1) overviewRaf = requestAnimationFrame(tick)
  }
  overviewRaf = requestAnimationFrame(tick)
}

function syncOverview() {
  const index = Math.max(0, columnIds().indexOf(store.ui.listId))
  setIndicator(index, false)
  scrollOverviewTo(index, false)
}

// 点击段、手势切列、总览跳转统一走这里：track 与共享指示器同时设置同一条
// 240ms 曲线，且绝不 paint() 全量重绘，否则刚设置的过渡会被新 track 吞掉。
function animateToList(next) {
  const ids = columnIds()
  const targetId = ids[next]
  const track = document.querySelector('#track')
  const ms = prefersReduced() ? 0 : SWIPE_MS
  if (track) {
    track.style.transition = ms ? `transform ${ms}ms ${SWIPE_EASE}` : 'none'
    track.style.transform = `translateX(${-next * 100}%)`
  }
  setIndicator(next, ms > 0)
  scrollOverviewTo(next, ms > 0)
  if (targetId) selectList(targetId)
  document.querySelectorAll('.seg[data-act="pick-list"]').forEach((seg, index) => {
    const on = index === next
    seg.classList.toggle('on', on)
    seg.setAttribute('aria-current', on ? 'true' : 'false')
  })
  const active = document.querySelector(`.seg[data-index="${next}"]`)
  if (active) {
    const name = document.querySelector('#overview-name')
    const count = document.querySelector('#overview-count')
    if (name) name.textContent = active.dataset.name || ''
    if (count) count.textContent = `${active.dataset.total || 0} 张`
  }
}

function openSheet(entry, focusSel) {
  ui.stack.push(entry)
  sheetDepth = ui.stack.length
  try { history.pushState({ kanbanSheet: sheetDepth }, '') } catch { /* 非浏览器环境忽略 */ }
  ui.sheetAnim = true
  ui.openedAt = Date.now()
  ui.focusSel = focusSel || ''
  paintLayer()
}

function closeSheet() {
  const top = ui.stack.pop()
  if (top?.kind === 'prompt') ui.prompt = null
  if (top?.kind === 'confirm') ui.confirm = null
  ui.sheetAnim = false
  paintLayer()
}

function closeAllSheets() {
  ui.stack = []
  ui.prompt = null
  ui.confirm = null
  ui.sheetAnim = false
  paint()
}

function sheetTop() {
  return ui.stack[ui.stack.length - 1] || null
}

function askPrompt({ title, value = '', placeholder = '', okText = '确定', onOk }) {
  ui.prompt = { title, value, placeholder, okText, onOk }
  openSheet({ kind: 'prompt' }, '#prompt-input')
}

function askConfirm({ text, detail = '', okText = '删除', onOk }) {
  ui.confirm = { text, detail, okText, onOk }
  openSheet({ kind: 'confirm' })
}

function currentColumns() {
  return buildBoard(store.snapshot, store.ui).columns
}

function ensureActiveList() {
  const board = buildBoard(store.snapshot, store.ui)
  if (board.projectId !== store.ui.projectId) store.ui.projectId = board.projectId
  if (board.columns.length && !board.columns.some((list) => list.id === store.ui.listId)) {
    store.ui.listId = board.columns[0].id
  }
}

function moveToList(cardId, listId, target) {
  if (target === 'composer') {
    const top = sheetTop()
    if (top?.kind === 'move') {
      ui.stack.pop()
      const composer = sheetTop()
      if (composer?.kind === 'composer') composer.listId = listId
    }
    paint()
    return
  }
  const card = store.snapshot.cards.find((item) => item.id === cardId)
  if (!card || card.listId === listId) {
    if (sheetTop()?.kind === 'move') closeSheet()
    return
  }
  act({ id: uid(), type: 'card.move', payload: { id: cardId, listId, index: 0 } })
  setUi({ listId })
  if (sheetTop()?.kind === 'move') closeSheet()
  toast('已移动')
}

document.addEventListener('click', (event) => {
  if (suppressClicks > 0) {
    suppressClicks -= 1
    event.preventDefault()
    return
  }
  // 退出动画播放期间忽略点击，避免动画未结束就改变弹层栈
  if (sheetExiting) return
  const node = event.target.closest('[data-act]')
  if (!node) {
    if (ui.stack.length && !event.target.closest('.sheet')) {
      dismissSheet(closeSheet)
    }
    return
  }
  const actName = node.dataset.act
  const id = node.dataset.id || ''
  const value = node.dataset.value || ''

  switch (actName) {
    case 'backdrop':
      if (Date.now() - (ui.openedAt || 0) < 300) return
      dismissSheet(closeSheet)
      return
    case 'close-sheet':
      dismissSheet(closeSheet)
      return
    case 'sheet-back':
      dismissSheet(closeSheet)
      return
    case 'pick-list': {
      const next = columnIds().indexOf(id)
      if (next >= 0) animateToList(next)
      return
    }
    case 'overview-sheet':
      openSheet({ kind: 'overview-sheet' })
      return
    case 'overview-pick': {
      const next = columnIds().indexOf(id)
      closeSheet()
      if (next >= 0) animateToList(next)
      return
    }
    case 'project':
      openSheet({ kind: 'project' })
      return
    case 'more':
      openSheet({ kind: 'more' })
      return
    case 'pick-project': {
      ui.stack = []
      setUi({ projectId: id, listId: '' })
      ensureActiveList()
      paint()
      return
    }
    case 'new-project':
      askPrompt({
        title: '新建项目',
        placeholder: '项目名称',
        okText: '创建',
        onOk: (name) => {
          createProject(name)
          closeAllSheets()
          toast('项目已创建')
        },
      })
      return
    case 'rename-project': {
      const project = store.snapshot.projects.find((item) => item.id === store.ui.projectId)
      if (!project) return
      askPrompt({
        title: '重命名项目',
        value: project.name,
        okText: '保存',
        onOk: (name) => {
          act({ id: uid(), type: 'project.rename', payload: { id: project.id, name } })
          closeAllSheets()
        },
      })
      return
    }
    case 'delete-project': {
      const project = store.snapshot.projects.find((item) => item.id === store.ui.projectId)
      if (!project) return
      askConfirm({
        text: `删除项目「${project.name}」？`,
        detail: '里面的列表、卡片、评论会一起删掉。',
        onOk: () => {
          act({ id: uid(), type: 'project.delete', payload: { id: project.id } })
          setUi({ projectId: '', listId: '' })
          ensureActiveList()
          closeAllSheets()
        },
      })
      return
    }
    case 'new-list':
      askPrompt({
        title: '新建列表',
        placeholder: '列表名称',
        okText: '创建',
        onOk: (name) => {
          createList(name)
          closeAllSheets()
        },
      })
      return
    case 'lists':
      openSheet({ kind: 'lists' })
      return
    case 'list-actions':
      openSheet({ kind: 'list-actions', listId: id })
      return
    case 'rename-list': {
      const list = store.snapshot.lists.find((item) => item.id === id)
      if (!list) return
      askPrompt({
        title: '重命名列表',
        value: list.name,
        okText: '保存',
        onOk: (name) => {
          act({ id: uid(), type: 'list.rename', payload: { id, name } })
          ui.stack = []
          paint()
        },
      })
      return
    }
    case 'move-list': {
      const list = store.snapshot.lists.find((item) => item.id === id)
      if (!list) return
      const ids = store.snapshot.lists
        .filter((item) => item.projectId === list.projectId)
        .sort((a, b) => a.position - b.position)
        .map((item) => item.id)
      const from = ids.indexOf(id)
      const to = from + (node.dataset.dir === 'up' ? -1 : 1)
      if (from < 0 || to < 0 || to >= ids.length) { toast('已经到头了'); return }
      ids.splice(from, 1)
      ids.splice(to, 0, id)
      act({ id: uid(), type: 'list.reorder', payload: { projectId: list.projectId, ids } })
      paint()
      return
    }
    case 'nudge-card': {
      const card = store.snapshot.cards.find((item) => item.id === id)
      if (!card) return
      const siblings = store.snapshot.cards
        .filter((item) => item.listId === card.listId)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      const from = siblings.findIndex((item) => item.id === id)
      const to = from + (node.dataset.dir === 'up' ? -1 : 1)
      if (from < 0 || to < 0 || to >= siblings.length) { toast('已经到头了'); return }
      act({ id: uid(), type: 'card.move', payload: { id, listId: card.listId, index: to } })
      paint()
      return
    }
    case 'hide-list': {
      const list = store.snapshot.lists.find((item) => item.id === id)
      if (!list) return
      act({ id: uid(), type: 'list.hide', payload: { id, hidden: !list.hidden } })
      ui.stack = []
      ensureActiveList()
      paint()
      return
    }
    case 'delete-list': {
      const list = store.snapshot.lists.find((item) => item.id === id)
      if (!list) return
      askConfirm({
        text: `删除列表「${list.name}」？`,
        detail: `里面 ${store.snapshot.cards.filter((card) => card.listId === id).length} 张卡片会一起删掉，且不能恢复。`,
        onOk: () => {
          act({ id: uid(), type: 'list.delete', payload: { id } })
          ui.stack = []
          ensureActiveList()
          paint()
        },
      })
      return
    }
    case 'show-list':
      act({ id: uid(), type: 'list.hide', payload: { id, hidden: false } })
      paint()
      return
    case 'hidden':
      openSheet({ kind: 'hidden' })
      return
    case 'filter':
      openSheet({ kind: 'filter' })
      return
    case 'filter-priority':
    case 'filter-done':
    case 'filter-tag': {
      const key = actName === 'filter-priority' ? 'priority' : actName === 'filter-done' ? 'done' : 'tagId'
      const filter = { ...store.ui.filter }
      filter[key] = filter[key] === value ? '' : value
      setUi({ filter })
      paint()
      return
    }
    case 'filter-reset':
      setUi({ filter: { priority: '', tagId: '', done: '' } })
      paint()
      return
    case 'sort':
      openSheet({ kind: 'sort' })
      return
    case 'set-sort':
      setUi({ sort: { key: node.dataset.key, dir: node.dataset.dir || 'desc' } })
      closeSheet()
      return
    case 'add-card':
      ui.composerText = ''
      openSheet({ kind: 'composer', listId: node.dataset.list || store.ui.listId }, '#composer-input')
      return
    case 'composer-target':
      openSheet({ kind: 'move', target: 'composer', cardId: '' })
      return
    case 'create-card': {
      const input = document.querySelector('#composer-input')
      const text = (input?.value || '').trim()
      if (!text) { focusQuiet(input); return }
      const top = sheetTop()
      const cardId = createCard(text, top?.listId || store.ui.listId)
      if (input) { input.value = ''; focusQuiet(input) }
      ui.composerText = ''
      if (cardId) toast('已添加')
      return
    }
    case 'open-card':
      ui.commentDraft = ''
      ui.commentImages = []
      openSheet({ kind: 'detail', cardId: id })
      return
    case 'card-actions':
      openSheet({ kind: 'actions', cardId: id })
      return
    case 'toggle-card': {
      const card = store.snapshot.cards.find((item) => item.id === id)
      if (!card) return
      act({ id: uid(), type: 'card.patch', payload: { id, done: !card.done } })
      paint()
      return
    }
    case 'toggle-done': {
      const card = store.snapshot.cards.find((item) => item.id === id)
      if (!card) return
      act({ id: uid(), type: 'card.patch', payload: { id, done: !card.done } })
      paint()
      return
    }
    case 'set-priority':
      act({ id: uid(), type: 'card.patch', payload: { id, priority: value } })
      paint()
      return
    case 'due': {
      const card = store.snapshot.cards.find((item) => item.id === id)
      ui.dueDraft = timeValue(card?.dueAt)
      openSheet({ kind: 'due', cardId: id })
      return
    }
    case 'quick-due': {
      const cardId = sheetTop()?.cardId
      const dueAt = value === 'today' ? dayOffset(0, 18) : value === 'tomorrow' ? dayOffset(1, 9) : nextMonday(9)
      act({ id: uid(), type: 'card.patch', payload: { id: cardId, dueAt } })
      closeSheet()
      return
    }
    case 'save-due': {
      const cardId = sheetTop()?.cardId
      const date = document.querySelector('#due-date')?.value || ''
      const time = document.querySelector('#due-time')?.value || '09:00'
      act({ id: uid(), type: 'card.patch', payload: { id: cardId, dueAt: date ? dueFromLocal(date, time) : null } })
      closeSheet()
      return
    }
    case 'clear-due': {
      const cardId = sheetTop()?.cardId
      act({ id: uid(), type: 'card.patch', payload: { id: cardId, dueAt: null } })
      closeSheet()
      return
    }
    case 'move':
      openSheet({ kind: 'move', cardId: id })
      return
    case 'move-to':
      moveToList(sheetTop()?.cardId || '', id, sheetTop()?.target)
      return
    case 'tagpick':
      openSheet({ kind: 'tagpick', cardId: id })
      return
    case 'toggle-tag': {
      const top = sheetTop()
      const cardId = top?.cardId
      if (!cardId) return
      const current = store.snapshot.cardTags.filter((item) => item.cardId === cardId).map((item) => item.tagId)
      const tagIds = current.includes(id) ? current.filter((item) => item !== id) : current.concat(id)
      act({ id: uid(), type: 'card.setTags', payload: { cardId, tagIds } })
      paint()
      return
    }
    case 'tag-draft-style':
      setUi({ tagDraft: { ...(store.ui.tagDraft || { style: 'blue', font: 'sans' }), style: value } })
      paint()
      return
    case 'create-tag': {
      const input = document.querySelector('#tag-name')
      const name = (input?.value || '').trim()
      if (!name) { focusQuiet(input); return }
      const draft = store.ui.tagDraft || { style: 'blue', font: 'sans' }
      const tagId = uid()
      act({ id: uid(), type: 'tag.create', payload: { id: tagId, name, style: draft.style || 'blue', font: draft.font || 'sans' } })
      const cardId = node.dataset.card || sheetTop()?.cardId
      if (cardId) {
        const current = store.snapshot.cardTags.filter((item) => item.cardId === cardId).map((item) => item.tagId)
        act({ id: uid(), type: 'card.setTags', payload: { cardId, tagIds: current.concat(tagId) } })
      }
      setUi({ tagDraft: { style: 'blue', font: 'sans' } })
      paint()
      return
    }
    case 'tags':
      openSheet({ kind: 'tags' })
      return
    case 'tag-style-open':
      setUi({ tagStyleId: store.ui.tagStyleId === id ? '' : id })
      paint()
      return
    case 'tag-style':
      act({ id: uid(), type: 'tag.patch', payload: { id, style: value } })
      paint()
      return
    case 'tag-font':
      act({ id: uid(), type: 'tag.patch', payload: { id, font: node.dataset.font } })
      paint()
      return
    case 'tag-delete':
      askConfirm({
        text: '删除这个标签？',
        detail: '所有卡片上的这个标签都会去掉。',
        onOk: () => {
          act({ id: uid(), type: 'tag.delete', payload: { id } })
          paint()
        },
      })
      return
    case 'add-sub': {
      const input = document.querySelector('#sub-input')
      const text = (input?.value || '').trim()
      if (!text) { focusQuiet(input); return }
      const cardId = node.dataset.id
      act({ id: uid(), type: 'subtask.create', payload: { id: uid(), cardId, title: text } })
      paint()
      focusQuiet(document.querySelector('#sub-input'))
      return
    }
    case 'toggle-sub': {
      const sub = store.snapshot.subtasks.find((item) => item.id === id)
      if (!sub) return
      act({ id: uid(), type: 'subtask.patch', payload: { id, done: !sub.done } })
      paint()
      return
    }
    case 'delete-sub':
      act({ id: uid(), type: 'subtask.delete', payload: { id } })
      paint()
      return
    case 'drop-image':
      ui.commentImages = ui.commentImages.filter((image) => image.id !== id)
      paint()
      return
    case 'send-comment': {
      const body = (document.querySelector('#comment-input')?.value || '').trim()
      if (!body && !ui.commentImages.length) return
      act({
        id: uid(),
        type: 'comment.create',
        payload: { id: uid(), cardId: id, body, images: ui.commentImages },
      })
      ui.commentDraft = ''
      ui.commentImages = []
      paint()
      toast('已发送')
      return
    }
    case 'delete-comment':
      act({ id: uid(), type: 'comment.delete', payload: { id } })
      paint()
      return
    case 'delete-card': {
      const card = store.snapshot.cards.find((item) => item.id === id)
      if (!card) return
      askConfirm({
        text: '删除这张卡片？',
        detail: '子任务、评论和图片会一起删掉，且不能恢复。',
        onOk: () => {
          act({ id: uid(), type: 'card.delete', payload: { id } })
          closeAllSheets()
        },
      })
      return
    }
    case 'settings':
      openSheet({ kind: 'settings' })
      return
    case 'save-connection': {
      const base = document.querySelector('#set-base')?.value || ''
      const token = document.querySelector('#set-token')?.value || ''
      const button = node
      button.disabled = true
      saveConnection(base, token)
        .then(() => {
          closeAllSheets()
          toast('已连上服务器')
        })
        .catch((err) => {
          button.disabled = false
          toast(err.message || '连接失败')
        })
      return
    }
    case 'sync-now':
      if (!store.settings.base || !store.settings.token) {
        toast('先在设置里填服务器地址和 token')
        return
      }
      sync().then(() => {
        if (store.syncError) toast(store.syncError)
        else toast('已是最新')
      })
      return
    case 'backup-now':
      backupNow().then(() => toast('已发到备份邮箱')).catch((err) => toast(err.message))
      return
    case 'clear-local':
      askConfirm({
        text: '清空这台手机上的看板数据？',
        detail: '服务器上的不会动。下次打开会重新从服务器拉一次。',
        okText: '清空',
        onOk: () => {
          clearDemo()
          closeAllSheets()
          toast('本地已清空')
        },
      })
      return
    case 'prompt-ok': {
      const prompt = ui.prompt
      const entry = sheetTop()
      const input = document.querySelector('#prompt-input')
      const name = (input?.value || '').trim()
      if (!name) { focusQuiet(input); return }
      ui.prompt = null
      if (ui.stack[ui.stack.length - 1] === entry) ui.stack.pop()
      if (prompt?.onOk) prompt.onOk(name)
      else paint()
      return
    }
    case 'confirm-ok': {
      const confirm = ui.confirm
      const top = sheetTop()
      if (top?.kind === 'confirm') ui.stack.pop()
      ui.confirm = null
      if (confirm?.onOk) confirm.onOk()
      paint()
      return
    }
    default:
      return
  }
})

document.addEventListener('change', async (event) => {
  const target = event.target
  if (target.id === 'detail-title') {
    const cardId = target.closest('[data-card]')?.dataset.card
    const text = target.value.trim()
    if (cardId && text) act({ id: uid(), type: 'card.patch', payload: { id: cardId, title: text } })
    return
  }
  if (target.id === 'set-base' || target.id === 'set-token') return
  if (target.matches('input[type="file"]')) {
    const kind = target.dataset.file
    if (kind === 'comment') {
      const files = [...target.files]
      target.value = ''
      for (const file of files) {
        try {
          ui.commentImages.push(await shrinkImage(file))
          paint()
        } catch {
          toast('这张图读不出来')
        }
      }
      return
    }
    if (kind === 'import') {
      const file = target.files[0]
      target.value = ''
      if (!file) return
      askConfirm({
        text: '用这个备份覆盖全部看板？',
        detail: '服务器上的项目、列表、卡片、评论都会换成文件里的那份，还没同步的改动会丢掉。',
        okText: '导入',
        onOk: () => {
          importBackup(file)
            .then(() => { closeAllSheets(); toast('导入完成') })
            .catch((err) => toast(err.message))
        },
      })
    }
  }
})

document.addEventListener('input', (event) => {
  const target = event.target
  if (target.id === 'comment-input') ui.commentDraft = target.value
  if (target.id === 'composer-input') ui.composerText = target.value
  if (target.id === 'detail-title') autoGrow(target)
})

function autoGrow(el) {
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

function autoGrowTitles() {
  document.querySelectorAll('#detail-title').forEach((el) => {
    if (!el.style.height) autoGrow(el)
  })
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file)
  const max = 1440
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
  const buffer = await blob.arrayBuffer()
  return { id: uid(), mime: 'image/jpeg', dataBase64: bytesToBase64(new Uint8Array(buffer)) }
}

let swipe = null
let press = null
let pull = null
let sheetDrag = null

function columnIds() {
  return currentColumns().map((list) => list.id)
}

document.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 1) return
  if (sheetExiting) return
  const touch = event.touches[0]

  const sheet = event.target.closest('.sheet')
  if (sheet) {
    const fromHeader = event.target.closest('.grab, .sheet-h') && !event.target.closest('button')
    if (fromHeader) {
      sheetDrag = { el: sheet, startY: touch.clientY, dy: 0, time: Date.now() }
    }
    return
  }

  const card = event.target.closest('article.card')
  if (card && !event.target.closest('button')) {
    press = {
      id: card.dataset.id,
      x: touch.clientX,
      y: touch.clientY,
      fired: false,
      timer: setTimeout(() => {
        if (!press) return
        press.fired = true
        if (navigator.vibrate) navigator.vibrate(12)
        openSheet({ kind: 'actions', cardId: card.dataset.id })
      }, 460),
    }
  }

  const pager = event.target.closest('#pager')
  if (pager) {
    const track = pager.querySelector('#track')
    swipe = {
      x: touch.clientX,
      y: touch.clientY,
      dx: 0,
      axis: '',
      time: Date.now(),
      index: Math.max(0, columnIds().indexOf(store.ui.listId)),
      width: pager.clientWidth,
      track,
      pane: event.target.closest('.pane'),
    }
  }
}, { passive: true })

document.addEventListener('touchmove', (event) => {
  const touch = event.touches[0]

  if (press) {
    if (Math.abs(touch.clientX - press.x) > 8 || Math.abs(touch.clientY - press.y) > 8) {
      clearTimeout(press.timer)
      press = null
    }
  }

  if (sheetDrag) {
    const dy = touch.clientY - sheetDrag.startY
    if (dy > 0) {
      sheetDrag.dy = dy
      const { sheet, backdrop } = sheetParts()
      if (sheet) {
        sheet.style.animation = 'none'
        sheet.style.transition = 'none'
        sheet.style.transform = `translateY(${dy}px)`
      }
      if (backdrop) {
        backdrop.style.animation = 'none'
        backdrop.style.transition = 'none'
        backdrop.style.opacity = String(Math.max(0, 1 - dy / 420))
      }
    }
    return
  }

  if (!swipe) return
  const dx = touch.clientX - swipe.x
  const dy = touch.clientY - swipe.y

  if (!swipe.axis) {
    if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return
    swipe.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y'
    if (swipe.axis === 'x') swipe.track.style.transition = 'none'
    if (swipe.axis === 'y' && swipe.pane && swipe.pane.scrollTop <= 0 && dy > 0) {
      pull = { start: touch.clientY, pane: swipe.pane }
    }
  }

  if (swipe.axis === 'x') {
    const ids = columnIds().length
    let shift = dx
    if ((swipe.index === 0 && dx > 0) || (swipe.index === ids - 1 && dx < 0)) shift = dx * 0.3
    swipe.dx = shift
    swipe.track.style.transform = `translateX(calc(${-swipe.index * 100}% + ${shift}px))`
    // 跟手阶段也让选中指示器按位移比例预流动，松手时才不会突然跳一下
    const g = overviewGeometry()
    const indicator = document.querySelector('.overview-indicator')
    if (g && indicator) {
      indicator.style.transition = 'none'
      indicator.style.transform = `translateX(${((swipe.index - shift / swipe.width) * g.step).toFixed(2)}px)`
    }
    return
  }

  if (pull) {
    const dyPull = Math.min(110, touch.clientY - pull.start)
    const indicator = document.querySelector('#pull')
    if (indicator) {
      indicator.classList.toggle('on', dyPull > 52)
      indicator.classList.toggle('ready', dyPull > 76)
      indicator.style.marginTop = `${Math.min(44, dyPull / 3)}px`
    }
  }
}, { passive: true })

document.addEventListener('touchend', () => {
  if (press) {
    clearTimeout(press.timer)
    if (press.fired) suppressNextClick(320)
    press = null
  }

  if (sheetDrag) {
    const { dy, time } = sheetDrag
    const dt = Math.max(1, Date.now() - time)
    const velocity = dy / dt
    // 距离够远，或短距离快速甩动，才判定关闭；其余情况平滑回弹
    const shouldClose = dy > 110 || (dy > 24 && velocity > 0.45)
    sheetDrag = null
    if (shouldClose) dismissSheet(closeSheet)
    else snapSheetBack()
    return
  }

  if (pull) {
    const indicator = document.querySelector('#pull')
    const ready = Boolean(indicator?.classList.contains('ready'))
    if (indicator) {
      indicator.classList.remove('on', 'ready')
      indicator.style.marginTop = ''
    }
    pull = null
    if (ready) {
      if (store.settings.base && store.settings.token) {
        toast('正在同步')
        sync()
      } else {
        toast('还没连服务器')
      }
    }
  }

  if (!swipe) return
  const { dx, width, index } = swipe
  const swiped = swipe.axis === 'x'
  const ids = columnIds()
  const threshold = Math.min(72, width * 0.2)
  let next = index
  if (dx < -threshold) next = index + 1
  else if (dx > threshold) next = index - 1
  next = Math.max(0, Math.min(ids.length - 1, next))
  swipe = null
  if (swiped) suppressNextClick(240)
  // track、共享指示器、状态、高亮、当前标题一律交给同一个动画函数，
  // 保证用同一条曲线同时收敛，且始终不重建 track。
  animateToList(next)
}, { passive: true })

document.addEventListener('touchcancel', () => {
  if (press) { clearTimeout(press.timer); press = null }
  if (sheetDrag) {
    sheetDrag = null
    snapSheetBack()
  }
  pull = null
  if (swipe) {
    swipe.track.style.transition = `transform ${SWIPE_MS}ms ${SWIPE_EASE}`
    swipe.track.style.transform = `translateX(${-swipe.index * 100}%)`
    swipe = null
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ui.stack.length) {
    dismissSheet(closeSheet)
    return
  }
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
  if (event.target.id === 'sub-input') {
    event.preventDefault()
    document.querySelector('[data-act="add-sub"]')?.click()
    return
  }
  if (event.target.id === 'prompt-input') {
    event.preventDefault()
    document.querySelector('[data-act="prompt-ok"]')?.click()
    return
  }
  if (event.target.id === 'tag-name') {
    event.preventDefault()
    document.querySelector('[data-act="create-tag"]')?.click()
    return
  }
  if (event.target.id === 'composer-input' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    document.querySelector('[data-act="create-card"]')?.click()
  }
})

let kbRaf = 0
let lastKb = -1
function syncKeyboard() {
  const vv = window.visualViewport
  if (!vv) return
  // 键盘动画期间 resize 会逐帧触发：合并到下一帧，且值没变就不写 CSS 变量，
  // 避免弹层高度和位置被反复重算成闪动。
  if (kbRaf) return
  kbRaf = requestAnimationFrame(() => {
    kbRaf = 0
    // 只取高度差：弹层打开时 body.locked 不可滚动，且聚焦已禁止自动滚动，
    // vv.offsetTop 若变化只可能来自浏览器 UI（地址栏等），不该被当成「键盘变矮」。
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height))
    if (kb === lastKb) return
    lastKb = kb
    document.documentElement.style.setProperty('--kb', `${kb}px`)
  })
}

if (window.visualViewport) {
  // 只响应尺寸变化。visualViewport.scroll 会在页面滚动时触发，把滚动偏移
  // 当成键盘高度会形成「滚动 → --kb 变化 → 布局变化 → 再滚动」的抖动环。
  window.visualViewport.addEventListener('resize', syncKeyboard)
  syncKeyboard()
}

start()
ensureActiveList()
paint()

window.addEventListener('resize', () => {
  const track = document.querySelector('#track')
  if (track) {
    const index = Math.max(0, columnIds().indexOf(store.ui.listId))
    track.style.transform = `translateX(${-index * 100}%)`
  }
  syncOverview()
  syncKeyboard()
})

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}

window.__kanban = { store, ui, paint }
