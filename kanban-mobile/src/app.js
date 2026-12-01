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
  const chips = document.querySelector('#chips')
  return { panes, chips: chips ? chips.scrollLeft : 0 }
}

function restoreScrolls(saved) {
  document.querySelectorAll('.pane').forEach((pane) => {
    const top = saved.panes[pane.dataset.list]
    if (typeof top === 'number') pane.scrollTop = top
  })
  const chips = document.querySelector('#chips')
  if (chips) {
    chips.scrollLeft = saved.chips
    const active = chips.querySelector('.chip.on')
    if (active) {
      const left = active.offsetLeft - 16
      if (left < chips.scrollLeft || left + active.offsetWidth > chips.scrollLeft + chips.clientWidth) {
        chips.scrollLeft = Math.max(0, left)
      }
    }
  }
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

function paint() {
  paintBoard()
  paintLayer()
}

function paintBoard() {
  const scrolls = captureScrolls()
  boardEl.innerHTML = boardHtml(store, ui)
  restoreScrolls(scrolls)
}

function paintLayer() {
  const focus = captureFocus()
  // 弹层已经打开时重绘，不要重播遮罩淡入动画，否则背景会一闪一闪
  ui.backdropFresh = !layerEl.querySelector('.backdrop')
  layerEl.innerHTML = layerHtml(store, ui)
  document.body.classList.toggle('locked', ui.stack.length > 0)
  ui.sheetAnim = false
  if (focus) restoreFocus(focus)
  if (ui.focusSel) {
    const target = document.querySelector(ui.focusSel)
    ui.focusSel = ''
    if (target) setTimeout(() => target.focus({ preventScroll: false }), 60)
  }
  autoGrowTitles()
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

function openSheet(entry, focusSel) {
  ui.stack.push(entry)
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
  const node = event.target.closest('[data-act]')
  if (!node) {
    if (ui.stack.length && !event.target.closest('.sheet')) {
      closeSheet()
    }
    return
  }
  const actName = node.dataset.act
  const id = node.dataset.id || ''
  const value = node.dataset.value || ''

  switch (actName) {
    case 'backdrop':
      if (Date.now() - (ui.openedAt || 0) < 300) return
      closeSheet()
      return
    case 'close-sheet':
      closeSheet()
      return
    case 'sheet-back':
      closeSheet()
      return
    case 'pick-list': {
      setUi({ listId: id })
      paint()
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
      if (!text) { input?.focus(); return }
      const top = sheetTop()
      const cardId = createCard(text, top?.listId || store.ui.listId)
      if (input) { input.value = ''; input.focus() }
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
      if (!name) { input?.focus(); return }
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
      if (!text) { input?.focus(); return }
      const cardId = node.dataset.id
      act({ id: uid(), type: 'subtask.create', payload: { id: uid(), cardId, title: text } })
      paint()
      document.querySelector('#sub-input')?.focus()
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
      if (!name) { input?.focus(); return }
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
      sheetDrag.el.style.transition = 'none'
      sheetDrag.el.style.transform = `translateY(${dy}px)`
      const backdrop = document.querySelector('.backdrop')
      if (backdrop) backdrop.style.opacity = String(Math.max(0, 1 - dy / 420))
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
    const { dy, el, time } = sheetDrag
    const fast = dy > 40 && (Date.now() - time) < 260
    el.style.transition = ''
    el.style.transform = ''
    const backdrop = document.querySelector('.backdrop')
    if (backdrop) backdrop.style.opacity = ''
    sheetDrag = null
    if (dy > 110 || fast) closeSheet()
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
  const { dx, width, index, track } = swipe
  const swiped = swipe.axis === 'x'
  const ids = columnIds()
  const threshold = Math.min(72, width * 0.2)
  let next = index
  if (dx < -threshold) next = index + 1
  else if (dx > threshold) next = index - 1
  next = Math.max(0, Math.min(ids.length - 1, next))
  track.style.transition = 'transform 240ms cubic-bezier(.32,.72,0,1)'
  track.style.transform = `translateX(${-next * 100}%)`
  const targetId = ids[next]
  swipe = null
  if (swiped) suppressNextClick(240)
  if (targetId && targetId !== store.ui.listId) {
    // 不重绘整个看板：否则刚设置的 transform 过渡会被新 track 吞掉，
    // 变成生硬跳变。只更新状态、chips 高亮和滚动位置。
    selectList(targetId)
    const chips = document.querySelector('#chips')
    chips?.querySelectorAll('.chip[data-act="pick-list"]').forEach((chip) => {
      chip.classList.toggle('on', chip.dataset.id === targetId)
    })
    if (chips) {
      const active = chips.querySelector('.chip.on')
      if (active) {
        const left = active.offsetLeft - 16
        if (left < chips.scrollLeft || left + active.offsetWidth > chips.scrollLeft + chips.clientWidth) {
          chips.scrollLeft = Math.max(0, left)
        }
      }
    }
  }
}, { passive: true })

document.addEventListener('touchcancel', () => {
  if (press) { clearTimeout(press.timer); press = null }
  sheetDrag = null
  pull = null
  if (swipe) {
    swipe.track.style.transition = 'transform 240ms cubic-bezier(.32,.72,0,1)'
    swipe.track.style.transform = `translateX(${-swipe.index * 100}%)`
    swipe = null
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ui.stack.length) {
    closeSheet()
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

function syncKeyboard() {
  const vv = window.visualViewport
  if (!vv) return
  const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
  document.documentElement.style.setProperty('--kb', `${Math.round(kb)}px`)
}

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncKeyboard)
  window.visualViewport.addEventListener('scroll', syncKeyboard)
}

start()
ensureActiveList()
paint()

window.addEventListener('resize', () => {
  const track = document.querySelector('#track')
  if (!track) return
  const index = Math.max(0, columnIds().indexOf(store.ui.listId))
  track.style.transform = `translateX(${-index * 100}%)`
})

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}

window.__kanban = { store, ui, paint }
