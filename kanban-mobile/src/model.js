const PRIORITY_LABEL = { low: '低', normal: '普通', high: '优先', urgent: '紧急' }
const PRIORITY_RANK = { low: 0, normal: 1, high: 2, urgent: 3 }
const EDGE = { low: '#d0d3d8', normal: '', high: '#f0a020', urgent: '#cf1322' }
const TAG_STYLES = ['blue', 'stone', 'moss', 'amber', 'rose', 'ink', 'focus', 'hot']
const TAG_FONTS = ['sans', 'song', 'kai', 'yuan', 'mono']

export { PRIORITY_LABEL, PRIORITY_RANK, EDGE, TAG_STYLES, TAG_FONTS }

export function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function emptySnapshot() {
  return {
    revision: 0,
    projects: [],
    lists: [],
    cards: [],
    subtasks: [],
    tags: [],
    cardTags: [],
    comments: [],
    images: [],
  }
}

function copy(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value))
}

function nextPosition(rows) {
  return rows.reduce((max, row) => Math.max(max, row.position), -1) + 1
}

function dropCards(snapshot, cardIds) {
  const commentIds = new Set(snapshot.comments.filter((item) => cardIds.has(item.cardId)).map((item) => item.id))
  snapshot.cards = snapshot.cards.filter((card) => !cardIds.has(card.id))
  snapshot.subtasks = snapshot.subtasks.filter((item) => !cardIds.has(item.cardId))
  snapshot.cardTags = snapshot.cardTags.filter((item) => !cardIds.has(item.cardId))
  snapshot.comments = snapshot.comments.filter((item) => !cardIds.has(item.cardId))
  snapshot.images = snapshot.images.filter((item) => !commentIds.has(item.commentId))
}

export function applyOp(snapshot, op) {
  const p = op.payload || {}
  const next = copy(snapshot)
  next.revision = snapshot.revision || 0
  switch (op.type) {
    case 'project.create':
      next.projects.push({ id: p.id, name: p.name, position: nextPosition(next.projects) })
      break
    case 'project.rename': {
      const project = next.projects.find((item) => item.id === p.id)
      if (project) project.name = p.name
      break
    }
    case 'project.delete': {
      const listIds = new Set(next.lists.filter((list) => list.projectId === p.id).map((list) => list.id))
      const cardIds = new Set(next.cards.filter((card) => listIds.has(card.listId)).map((card) => card.id))
      next.projects = next.projects.filter((item) => item.id !== p.id)
      next.lists = next.lists.filter((list) => !listIds.has(list.id))
      dropCards(next, cardIds)
      break
    }
    case 'list.create':
      next.lists.push({
        id: p.id,
        projectId: p.projectId,
        name: p.name,
        position: nextPosition(next.lists.filter((list) => list.projectId === p.projectId)),
        hidden: false,
      })
      break
    case 'list.rename': {
      const list = next.lists.find((item) => item.id === p.id)
      if (list) list.name = p.name
      break
    }
    case 'list.hide': {
      const list = next.lists.find((item) => item.id === p.id)
      if (list) list.hidden = Boolean(p.hidden)
      break
    }
    case 'list.delete': {
      const cardIds = new Set(next.cards.filter((card) => card.listId === p.id).map((card) => card.id))
      next.lists = next.lists.filter((list) => list.id !== p.id)
      dropCards(next, cardIds)
      break
    }
    case 'list.reorder':
      p.ids.forEach((id, index) => {
        const list = next.lists.find((item) => item.id === id && item.projectId === p.projectId)
        if (list) list.position = index
      })
      break
    case 'card.create': {
      if (next.cards.some((card) => card.id === p.id)) break
      const now = p.createdAt || new Date().toISOString()
      for (const card of next.cards) {
        if (card.listId === p.listId) card.position += 1
      }
      next.cards.push({
        id: p.id,
        listId: p.listId,
        title: p.title,
        done: false,
        priority: 'normal',
        dueAt: null,
        position: 0,
        createdAt: now,
        updatedAt: now,
      })
      break
    }
    case 'card.patch': {
      const card = next.cards.find((item) => item.id === p.id)
      if (!card) break
      if (p.title !== undefined) card.title = p.title
      if (p.done !== undefined) card.done = Boolean(p.done)
      if (p.priority !== undefined) card.priority = p.priority
      if (p.dueAt !== undefined) card.dueAt = p.dueAt
      card.updatedAt = new Date().toISOString()
      break
    }
    case 'card.move': {
      const card = next.cards.find((item) => item.id === p.id)
      if (!card) break
      const from = card.listId
      const others = next.cards
        .filter((item) => item.listId === p.listId && item.id !== p.id)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      const index = Math.max(0, Math.min(p.index, others.length))
      others.splice(index, 0, card)
      card.listId = p.listId
      others.forEach((item, i) => { item.position = i })
      card.updatedAt = new Date().toISOString()
      if (from !== p.listId) {
        next.cards
          .filter((item) => item.listId === from)
          .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
          .forEach((item, i) => { item.position = i })
      }
      break
    }
    case 'card.delete':
      dropCards(next, new Set([p.id]))
      break
    case 'subtask.create':
      next.subtasks.push({
        id: p.id,
        cardId: p.cardId,
        title: p.title,
        done: false,
        position: nextPosition(next.subtasks.filter((item) => item.cardId === p.cardId)),
      })
      break
    case 'subtask.patch': {
      const sub = next.subtasks.find((item) => item.id === p.id)
      if (!sub) break
      if (p.title !== undefined) sub.title = p.title
      if (p.done !== undefined) sub.done = Boolean(p.done)
      break
    }
    case 'subtask.delete':
      next.subtasks = next.subtasks.filter((item) => item.id !== p.id)
      break
    case 'tag.create':
      if (!next.tags.some((tag) => tag.id === p.id)) {
        next.tags.push({ id: p.id, name: p.name, style: p.style || 'blue', font: p.font || 'sans' })
      }
      break
    case 'tag.patch': {
      const tag = next.tags.find((item) => item.id === p.id)
      if (!tag) break
      if (p.style !== undefined) tag.style = p.style
      if (p.font !== undefined) tag.font = p.font
      break
    }
    case 'tag.delete':
      next.tags = next.tags.filter((item) => item.id !== p.id)
      next.cardTags = next.cardTags.filter((item) => item.tagId !== p.id)
      break
    case 'card.setTags':
      next.cardTags = next.cardTags.filter((item) => item.cardId !== p.cardId)
      for (const tagId of p.tagIds) next.cardTags.push({ cardId: p.cardId, tagId })
      break
    case 'comment.create':
      next.comments.push({ id: p.id, cardId: p.cardId, body: p.body, createdAt: p.createdAt || new Date().toISOString() })
      for (const image of p.images || []) {
        next.images.push({ id: image.id, commentId: p.id, mime: image.mime, dataBase64: image.dataBase64 })
      }
      break
    case 'comment.delete':
      next.comments = next.comments.filter((item) => item.id !== p.id)
      next.images = next.images.filter((item) => item.commentId !== p.id)
      break
    default:
      throw new Error('未知操作 ' + op.type)
  }
  return next
}

const ZONE = 'Asia/Shanghai'

function zoneParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const bag = Object.fromEntries(fmt.formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]))
  return { key: `${bag.year}-${bag.month}-${bag.day}`, month: Number(bag.month), day: Number(bag.day), hm: `${bag.hour}:${bag.minute}` }
}

function shiftKey(key, days) {
  const [year, month, day] = key.split('-').map(Number)
  const utc = new Date(Date.UTC(year, month - 1, day))
  utc.setUTCDate(utc.getUTCDate() + days)
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`
}

export function duePresentation(dueAt, now, done) {
  if (!dueAt) return { text: '', kind: 'none' }
  const due = new Date(dueAt)
  if (Number.isNaN(due.getTime())) return { text: '', kind: 'none' }
  const dueParts = zoneParts(due)
  const nowParts = zoneParts(now)
  let text
  if (dueParts.key === nowParts.key) text = `今天 ${dueParts.hm}`
  else if (dueParts.key === shiftKey(nowParts.key, -1)) text = `昨天 ${dueParts.hm}`
  else if (dueParts.key > nowParts.key) text = `${dueParts.month}月${dueParts.day}日`
  else text = `${dueParts.month}月${dueParts.day}日 ${dueParts.hm}`
  if (done) return { text, kind: 'done' }
  if (now.getTime() > due.getTime()) return { text, kind: 'overdue' }
  if (dueParts.key === nowParts.key) return { text, kind: 'today' }
  return { text, kind: 'future' }
}

export function dueShort(dueAt) {
  if (!dueAt) return ''
  const date = new Date(dueAt)
  if (Number.isNaN(date.getTime())) return ''
  const p = new Intl.DateTimeFormat('zh-CN', {
    timeZone: ZONE, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const bag = Object.fromEntries(p.map((part) => [part.type, part.value]))
  return `${bag.month}月${bag.day}日 ${bag.hour}:${bag.minute}`
}

export function subtaskPreview(subtasks) {
  const open = (subtasks || []).filter((item) => !item.done)
  return { lines: open.slice(0, 3).map((item) => item.title), more: Math.max(0, open.length - 3) }
}

export function sortCards(cards, sort) {
  const key = sort?.key || 'manual'
  if (key === 'manual') return cards
  const dir = sort.dir === 'asc' ? 1 : -1
  const value = (card) => {
    if (key === 'priority') return PRIORITY_RANK[card.priority] ?? 1
    if (key === 'created') return card.createdAt || ''
    if (key === 'updated') return card.updatedAt || card.createdAt || ''
    return card.position
  }
  return cards.slice().sort((a, b) => {
    const left = value(a)
    const right = value(b)
    if (left < right) return -1 * dir
    if (left > right) return 1 * dir
    return a.position - b.position
  })
}

export function matchCard(card, filter, tagIds) {
  if (filter.priority && card.priority !== filter.priority) return false
  if (filter.tagId && !(tagIds || []).includes(filter.tagId)) return false
  if (filter.done === 'yes' && !card.done) return false
  if (filter.done === 'no' && card.done) return false
  return true
}

export function tagClass(tag) {
  const style = TAG_STYLES.includes(tag?.style) ? tag.style : 'blue'
  const font = TAG_FONTS.includes(tag?.font) ? tag.font : 'sans'
  return `tag tag-style-${style} tag-font-${font}`
}

export function commentTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const when = zoneParts(date)
  const today = zoneParts(new Date())
  if (when.key === today.key) return `今天 ${when.hm}`
  if (when.key === shiftKey(today.key, -1)) return `昨天 ${when.hm}`
  return `${when.month}月${when.day}日 ${when.hm}`
}

export function timeValue(iso) {
  if (!iso) return { date: '', time: '' }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { date: '', time: '' }
  const pad = (n) => String(n).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

export function dueFromLocal(date, time) {
  if (!date) return null
  const value = new Date(`${date}T${time || '09:00'}`)
  return Number.isNaN(value.getTime()) ? null : value.toISOString()
}

export function dayOffset(days, hour = 9) {
  const now = new Date()
  now.setDate(now.getDate() + days)
  now.setHours(hour, 0, 0, 0)
  return now.toISOString()
}

export function nextMonday(hour = 9) {
  const now = new Date()
  const delta = (8 - now.getDay()) % 7 || 7
  now.setDate(now.getDate() + delta)
  now.setHours(hour, 0, 0, 0)
  return now.toISOString()
}

export function buildBoard(snapshot, ui, now = new Date()) {
  const projects = snapshot.projects.slice().sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const projectId = projects.some((item) => item.id === ui.projectId) ? ui.projectId : (projects[0]?.id || '')
  const lists = snapshot.lists
    .filter((list) => list.projectId === projectId)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const visible = lists.filter((list) => !list.hidden)
  const hidden = lists.filter((list) => list.hidden)
  const columns = visible.map((list) => {
    const cards = sortCards(
      snapshot.cards
        .filter((card) => card.listId === list.id)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
      ui.sort,
    ).filter((card) => {
      const tagIds = snapshot.cardTags.filter((item) => item.cardId === card.id).map((item) => item.tagId)
      return matchCard(card, ui.filter, tagIds)
    }).map((card) => {
      const tagIds = snapshot.cardTags.filter((item) => item.cardId === card.id).map((item) => item.tagId)
      return {
        ...card,
        edge: card.done ? '' : (EDGE[card.priority] || ''),
        due: duePresentation(card.dueAt, now, card.done),
        tags: snapshot.tags.filter((tag) => tagIds.includes(tag.id)),
        preview: subtaskPreview(snapshot.subtasks.filter((item) => item.cardId === card.id).sort((a, b) => a.position - b.position)),
        openSubs: snapshot.subtasks.filter((item) => item.cardId === card.id && !item.done).length,
        allSubs: snapshot.subtasks.filter((item) => item.cardId === card.id).length,
      }
    })
    return {
      ...list,
      cards,
      total: cards.length,
    }
  })
  const activeIndex = Math.max(0, columns.findIndex((list) => list.id === ui.listId))
  return { projects, projectId, columns, hidden, activeIndex }
}

// 概览统计直接读快照，不套用筛选/排序：概览要反映真实的整体分布，
// 而不是当前筛选下的局部结果。
export function overviewStats(snapshot, ui) {
  const projects = snapshot.projects.slice().sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  const projectId = projects.some((item) => item.id === ui.projectId) ? ui.projectId : (projects[0]?.id || '')
  const rows = snapshot.lists
    .filter((list) => list.projectId === projectId && !list.hidden)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((list) => {
      const cards = snapshot.cards.filter((card) => card.listId === list.id)
      const total = cards.length
      const done = cards.filter((card) => card.done).length
      // 风险只算「还没做完」的高优/紧急；已经完成的紧急卡不构成待处理压力。
      const hot = cards.filter((card) => !card.done && (PRIORITY_RANK[card.priority] ?? 1) >= PRIORITY_RANK.high).length
      return {
        id: list.id,
        name: list.name,
        total,
        done,
        unfinished: total - done,
        hot,
      }
    })
  const totalCards = rows.reduce((sum, row) => sum + row.total, 0)
  return {
    projectId,
    rows,
    max: Math.max(1, ...rows.map((row) => row.total)),
    totalCards,
    doneCards: rows.reduce((sum, row) => sum + row.done, 0),
    unfinishedCards: rows.reduce((sum, row) => sum + row.unfinished, 0),
    hotCards: rows.reduce((sum, row) => sum + row.hot, 0),
  }
}

export function demoSnapshot() {
  const project = 'p-work'
  const life = 'p-life'
  const lists = {
    todo: 'l-todo',
    doing: 'l-doing',
    done: 'l-done',
    home: 'l-home',
    bought: 'l-bought',
  }
  const snapshot = {
    revision: 1,
    projects: [
      { id: project, name: '需求管理', position: 0 },
      { id: life, name: '生活', position: 1 },
    ],
    lists: [
      { id: lists.todo, projectId: project, name: '待办', position: 0, hidden: false },
      { id: lists.doing, projectId: project, name: '进行中', position: 1, hidden: false },
      { id: lists.done, projectId: project, name: '已完成', position: 2, hidden: false },
      { id: lists.home, projectId: life, name: '家里', position: 0, hidden: false },
      { id: lists.bought, projectId: life, name: '已买', position: 1, hidden: false },
    ],
    cards: [
      {
        id: 'c1', listId: lists.todo, title: '看板移动端：重做卡片与详情交互', done: false, priority: 'urgent',
        dueAt: dayOffset(0, 18), position: 0, createdAt: dayOffset(-4, 10), updatedAt: dayOffset(-1, 20),
      },
      {
        id: 'c2', listId: lists.todo, title: '对账 10 月凭证，核对发票号', done: false, priority: 'high',
        dueAt: dayOffset(-1, 12), position: 1, createdAt: dayOffset(-6, 9), updatedAt: dayOffset(-2, 9),
      },
      {
        id: 'c3', listId: lists.todo, title: '给 ZTools 插件写 0.1.9 更新说明', done: false, priority: 'normal',
        dueAt: null, position: 2, createdAt: dayOffset(-3, 15), updatedAt: dayOffset(-3, 15),
      },
      {
        id: 'c4', listId: lists.todo, title: '整理 iWiki 评审意见并回复', done: false, priority: 'low',
        dueAt: dayOffset(2, 11), position: 3, createdAt: dayOffset(-2, 14), updatedAt: dayOffset(-2, 14),
      },
      {
        id: 'c5', listId: lists.doing, title: '服务端：备份邮件模板改成分项目统计', done: false, priority: 'high',
        dueAt: dayOffset(1, 16), position: 0, createdAt: dayOffset(-5, 11), updatedAt: dayOffset(0, 9),
      },
      {
        id: 'c6', listId: lists.doing, title: '手机端：加到主屏幕的引导文案', done: false, priority: 'normal',
        dueAt: null, position: 1, createdAt: dayOffset(-1, 10), updatedAt: dayOffset(-1, 10),
      },
      {
        id: 'c7', listId: lists.done, title: '修复拖拽跨列顺序错乱', done: true, priority: 'urgent',
        dueAt: dayOffset(-3, 18), position: 0, createdAt: dayOffset(-9, 10), updatedAt: dayOffset(-3, 18),
      },
      {
        id: 'c8', listId: lists.done, title: '标签支持宋体 / 楷体', done: true, priority: 'normal',
        dueAt: null, position: 1, createdAt: dayOffset(-11, 10), updatedAt: dayOffset(-8, 10),
      },
      {
        id: 'c9', listId: lists.home, title: '预约体检', done: false, priority: 'normal',
        dueAt: dayOffset(4, 10), position: 0, createdAt: dayOffset(-7, 20), updatedAt: dayOffset(-7, 20),
      },
      {
        id: 'c10', listId: lists.home, title: '换空调滤网', done: false, priority: 'low',
        dueAt: null, position: 1, createdAt: dayOffset(-12, 20), updatedAt: dayOffset(-12, 20),
      },
      {
        id: 'c11', listId: lists.bought, title: '洗衣液', done: true, priority: 'normal',
        dueAt: null, position: 0, createdAt: dayOffset(-2, 20), updatedAt: dayOffset(-2, 20),
      },
    ],
    subtasks: [
      { id: 's1', cardId: 'c1', title: '单列滑动切列', done: true, position: 0 },
      { id: 's2', cardId: 'c1', title: '详情改成 bottom sheet', done: false, position: 1 },
      { id: 's3', cardId: 'c1', title: '长按出操作菜单', done: false, position: 2 },
      { id: 's4', cardId: 'c2', title: '导出 10 月流水', done: true, position: 0 },
      { id: 's5', cardId: 'c2', title: '核对 3 张异常发票', done: false, position: 1 },
      { id: 's6', cardId: 'c5', title: '按项目分组算数量', done: false, position: 0 },
    ],
    tags: [
      { id: 't1', name: '产品', style: 'focus', font: 'sans' },
      { id: 't2', name: '财务', style: 'amber', font: 'sans' },
      { id: 't3', name: '评审', style: 'ink', font: 'song' },
      { id: 't4', name: '生活', style: 'moss', font: 'sans' },
    ],
    cardTags: [
      { cardId: 'c1', tagId: 't1' },
      { cardId: 'c2', tagId: 't2' },
      { cardId: 'c4', tagId: 't3' },
      { cardId: 'c9', tagId: 't4' },
    ],
    comments: [
      { id: 'm1', cardId: 'c1', body: '窄屏一屏只放一列，顶部用 chips 切，左右滑也切。', createdAt: dayOffset(-1, 21) },
    ],
    images: [],
  }
  return snapshot
}
