import {
  buildBoard, overviewStats, tagClass, PRIORITY_LABEL, TAG_STYLES,
  commentTime, timeValue, duePresentation,
} from './model.js'

const ICON = {
  chevronDown: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dots: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor"/></svg>',
  chevronRight: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="13.5" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 7l1.2-2.2h4.6L15.5 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
}

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

const PRIORITIES = ['low', 'normal', 'high', 'urgent']
const SORT_LABEL = {
  manual: '手动顺序',
  'priority:desc': '优先级 高到低',
  'priority:asc': '优先级 低到高',
  'created:desc': '创建 新到旧',
  'created:asc': '创建 旧到新',
  'updated:desc': '修改 新到旧',
  'updated:asc': '修改 旧到新',
}

function projectOf(snapshot, id) {
  return snapshot.projects.find((item) => item.id === id)
}

function listOf(snapshot, id) {
  return snapshot.lists.find((item) => item.id === id)
}

function filterSummary(store) {
  const parts = []
  const filter = store.ui.filter || {}
  if (filter.priority) parts.push(PRIORITY_LABEL[filter.priority])
  if (filter.done === 'yes') parts.push('已完成')
  if (filter.done === 'no') parts.push('未完成')
  if (filter.tagId) {
    const tag = store.snapshot.tags.find((item) => item.id === filter.tagId)
    if (tag) parts.push(tag.name)
  }
  return parts.length ? parts.join(' · ') : '全部'
}

function sortLabel(store) {
  const sort = store.ui.sort || { key: 'manual' }
  if (sort.key === 'manual') return '手动顺序'
  return SORT_LABEL[`${sort.key}:${sort.dir}`] || '手动顺序'
}

function unfinished(store, listId) {
  return store.snapshot.cards.filter((card) => card.listId === listId && !card.done).length
}

export function boardHtml(store, view) {
  const board = buildBoard(store.snapshot, store.ui)
  const project = projectOf(store.snapshot, board.projectId)
  const filterOn = Boolean(store.ui.filter?.priority || store.ui.filter?.tagId || store.ui.filter?.done)
  const banner = store.syncError
    ? `<button class="banner" data-act="sync-now">${escape(store.syncError)}<span>重试</span></button>`
    : ''

  if (!project) {
    return `<div class="app">
      <header class="top">
        <span class="proj static">看板</span>
        <button class="icon-btn" data-act="more" aria-label="更多">${ICON.dots}</button>
      </header>
      ${banner}
      <div class="blank">
        <div class="blank-mark">${ICON.plus}</div>
        <h2>还没有项目</h2>
        <p>一个项目一块看板，先建一个，再往里加列表和任务。</p>
        <button class="btn primary" data-act="new-project">新建项目</button>
        <button class="btn text" data-act="more">连接已有服务器</button>
      </div>
    </div>`
  }

  const stats = overviewStats(store.snapshot, store.ui)
  const activeRow = stats.rows[board.activeIndex] || stats.rows[0] || { name: '', total: 0 }
  const segments = stats.rows.map((row, index) => {
    const height = Math.max(4, Math.round((row.total / stats.max) * 24))
    const on = index === board.activeIndex
    return `<button class="seg${on ? ' on' : ''}" data-act="pick-list" data-id="${escape(row.id)}"
      data-index="${index}" data-name="${escape(row.name)}" data-total="${row.total}"
      aria-label="${escape(row.name)}，${row.total} 张，完成 ${row.done} 张" aria-current="${on ? 'true' : 'false'}">
      <span class="seg-bar" style="height:${height}px"></span>
    </button>`
  }).join('')

  const panes = board.columns.map((list) => `
    <section class="pane" data-list="${list.id}">
      ${list.cards.length
        ? list.cards.map((card) => cardHtml(card)).join('')
        : `<div class="pane-empty">
            <p>${filterOn ? '这个筛选下没有卡片' : '这一列还是空的'}</p>
            <button class="btn text" data-act="add-card" data-list="${list.id}">添加一张</button>
          </div>`}
      <div class="pane-tail"></div>
    </section>`).join('')

  return `<div class="app">
    <header class="top">
      <button class="proj" data-act="project">
        <span>${escape(project.name)}</span>${ICON.chevronDown}
      </button>
      <button class="icon-btn${filterOn ? ' badged' : ''}" data-act="more" aria-label="更多">${ICON.dots}${filterOn ? '<i class="badge"></i>' : ''}</button>
    </header>
    ${banner}
    <nav class="overview" id="overview" aria-label="列表概览">
      <div class="overview-segs">${segments}<div class="overview-indicator" aria-hidden="true"></div></div>
      <div class="overview-head">
        <div class="overview-title">
          <span id="overview-name">${escape(activeRow.name)}</span>
          <span class="overview-count" id="overview-count">${activeRow.total} 张</span>
        </div>
        <button class="overview-all" data-act="overview-sheet">总览</button>
      </div>
    </nav>
    ${board.columns.length
      ? `<div class="pager" id="pager">
          <div class="track" id="track" style="transform:translateX(${-board.activeIndex * 100}%)">${panes}</div>
        </div>
        <button class="fab" data-act="add-card" aria-label="新建任务">${ICON.plus}</button>`
      : `<div class="blank">
          <div class="blank-mark">${ICON.plus}</div>
          <h2>先建一个列表</h2>
          <p>列表就是看板上的一列，比如「待办」「进行中」。建好后就能往里加任务。</p>
          <button class="btn primary" data-act="new-list">新建列表</button>
        </div>`}
    <div class="pull" id="pull"></div>
  </div>`
}

function cardHtml(card) {
  const due = card.due.text
    ? `<span class="due ${card.due.kind}">${escape(card.due.text)}</span>`
    : ''
  const tags = card.tags.map((tag) => `<span class="${tagClass(tag)}">${escape(tag.name)}</span>`).join('')
  const subs = card.preview.lines.map((line) => `<span class="sub">· ${escape(line)}</span>`).join('')
  const more = card.preview.more ? `<span class="sub">还有 ${card.preview.more} 个</span>` : ''
  return `<article class="card${card.done ? ' is-done' : ''}" data-act="open-card" data-id="${card.id}">
    <i class="edge" style="background:${card.edge || 'transparent'}"></i>
    <div class="card-box">
      <div class="card-line">
        <button class="check${card.done ? ' on' : ''}" data-act="toggle-card" data-id="${card.id}" aria-label="完成">${card.done ? ICON.check : ''}</button>
        <p class="card-title">${escape(card.title)}</p>
      </div>
      ${(due || tags) ? `<div class="card-meta">${due}${tags}</div>` : ''}
      ${(subs || more) ? `<div class="card-subs">${subs}${more}</div>` : ''}
    </div>
  </article>`
}

export function layerHtml(store, ui) {
  const stack = ui.stack || []
  if (!stack.length) return ''
  const top = stack[stack.length - 1]
  const anim = ui.sheetAnim ? ' anim' : ''
  const tall = top.kind === 'detail' || top.kind === 'settings' ? ' tall' : ''
  // 重绘已打开的弹层时，遮罩若重播淡入动画会让背景一闪一闪。
  // 只有首次打开（backdropFresh 不为 false）才带 fade 动画。
  const backdropAnim = ui.backdropFresh === false ? ' no-anim' : ''
  return `<div class="backdrop${backdropAnim}" data-act="backdrop"></div>
    <div class="sheets">
      <section class="sheet${tall}${anim}" data-sheet="${top.kind}">
        <div class="grab" data-drag="grab"></div>
        ${sheetHtml(top, store, ui)}
      </section>
    </div>`
}

function header(title, options = {}) {
  const back = options.back
  return `<header class="sheet-h">
    <button class="sheet-nav" data-act="${back ? 'sheet-back' : 'close-sheet'}">${back ? '返回' : '关闭'}</button>
    <span class="sheet-title">${escape(title)}</span>
    <span class="sheet-side">${options.side || ''}</span>
  </header>`
}

function overviewSheet(store) {
  const stats = overviewStats(store.snapshot, store.ui)
  const donePct = stats.totalCards ? Math.round((stats.doneCards / stats.totalCards) * 100) : 0
  const rows = stats.rows.map((row) => {
    const pct = row.total ? Math.round((row.done / row.total) * 100) : 0
    const on = row.id === store.ui.listId
    // 主指标是「还剩多少没做」，比再重复一遍总数更有行动价值
    const left = row.total ? (row.unfinished ? `未完成 ${row.unfinished}` : '全部完成') : '空列表'
    const hot = row.hot ? `<span class="ov-hot"><i></i>紧急高优 ${row.hot}</span>` : ''
    return `<button class="ov-row${on ? ' on' : ''}" data-act="overview-pick" data-id="${escape(row.id)}"
      aria-label="${escape(row.name)}，未完成 ${row.unfinished} 张，紧急高优 ${row.hot} 张，完成 ${row.done}/${row.total}${on ? '，当前列' : ''}">
      <span class="ov-name">${escape(row.name)}${on ? '<i class="ov-now">当前</i>' : ''}</span>
      <span class="ov-left${row.unfinished ? '' : ' done'}">${left}</span>
      <span class="ov-bar"><span class="ov-track"><i style="width:${pct}%"></i></span><span class="ov-ratio">完成 ${row.done}/${row.total}</span></span>
      ${hot}
    </button>`
  }).join('')
  return `${header('列表总览', { side: `${stats.rows.length} 列` })}
    <div class="sheet-body">
      <div class="ov-summary">
        <div><b>${stats.totalCards}</b><span>总卡片</span></div>
        <div><b>${stats.unfinishedCards}</b><span>未完成</span></div>
        <div class="hot"><b>${stats.hotCards}</b><span>紧急高优</span></div>
        <div><b>${donePct}%</b><span>完成率</span></div>
      </div>
      <div class="ov-list">${rows || '<p class="hint">这个项目还没有列表</p>'}</div>
      <div class="actions" style="margin-top:14px"><button class="btn block" data-act="new-list">新建列表</button></div>
    </div>`
}

function sheetHtml(top, store, ui) {
  switch (top.kind) {
    case 'overview-sheet': return overviewSheet(store)
    case 'project': return projectSheet(store)
    case 'more': return moreSheet(store)
    case 'filter': return filterSheet(store)
    case 'sort': return sortSheet(store)
    case 'hidden': return hiddenSheet(store)
    case 'lists': return listsSheet(store)
    case 'list-actions': return listActionsSheet(top, store)
    case 'tags': return tagsSheet(store)
    case 'tagpick': return tagPickerSheet(top, store)
    case 'settings': return settingsSheet(store)
    case 'detail': return detailSheet(top, store, ui)
    case 'composer': return composerSheet(top, store, ui)
    case 'due': return dueSheet(top, store, ui)
    case 'move': return moveSheet(top, store)
    case 'prompt': return promptSheet(ui)
    case 'confirm': return confirmSheet(ui)
    case 'actions': return actionsSheet(top, store)
    default: return ''
  }
}

function projectSheet(store) {
  const rows = store.snapshot.projects
    .slice().sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((project) => {
      const current = project.id === store.ui.projectId
      const count = store.snapshot.lists
        .filter((list) => list.projectId === project.id)
        .reduce((sum, list) => sum + unfinished(store, list.id), 0)
      return `<button class="row pick${current ? ' on' : ''}" data-act="pick-project" data-id="${project.id}">
        <span class="row-main">${escape(project.name)}</span>
        <span class="row-value">${count} 项</span>
        ${current ? `<span class="row-check">${ICON.check}</span>` : ''}
      </button>`
    }).join('')
  return `${header('切换项目')}
    <div class="sheet-body">
      ${rows || '<p class="hint">还没有项目</p>'}
      <div class="actions">
        <button class="btn block" data-act="new-project">新建项目</button>
        ${store.ui.projectId ? `<button class="btn block" data-act="rename-project">重命名当前项目</button>
        <button class="btn block danger" data-act="delete-project">删除当前项目</button>` : ''}
      </div>
    </div>`
}

function moreSheet(store) {
  const value = (text) => `<span class="row-value">${escape(text)}</span>`
  return `${header('更多')}
    <div class="sheet-body">
      <div class="group">
        ${row('filter', '筛选', value(filterSummary(store)), 'chevron')}
        ${row('sort', '排序', value(sortLabel(store)), 'chevron')}
        ${row('hidden', '已隐藏的列表', value(`${buildBoard(store.snapshot, store.ui).hidden.length} 个`), 'chevron')}
      </div>
      <div class="group">
        ${row('lists', '管理列表', '', 'chevron')}
        ${row('tags', '标签管理', '', 'chevron')}
      </div>
      <div class="group">
        ${row('settings', '设置与同步', value(store.syncError ? '同步失败' : (store.settings.base ? '已连接' : '本地')), 'chevron')}
      </div>
      <p class="hint center">看板移动端 · 0.1.0</p>
    </div>`
}

function row(act, label, right = '', style = '', attrs = '') {
  return `<button class="row${style === 'chevron' ? ' link' : ''}" data-act="${act}" ${attrs}>
    <span class="row-main">${escape(label)}</span>
    ${right}
    ${style === 'chevron' ? `<span class="row-chevron">${ICON.chevronRight}</span>` : ''}
  </button>`
}

function chipGroup(label, items, current, act) {
  return `<div class="field">
    <p class="field-label">${escape(label)}</p>
    <div class="field-chips">
      ${items.map(([value, text]) => `<button class="tag-chip${current === value ? ' on' : ''}" data-act="${act}" data-value="${escape(value)}">${escape(text)}</button>`).join('')}
    </div>
  </div>`
}

function filterSheet(store) {
  const filter = store.ui.filter || {}
  const tags = [['', '不限']].concat(store.snapshot.tags.map((tag) => [tag.id, tag.name]))
  return `${header('筛选')}
    <div class="sheet-body">
      ${chipGroup('优先级', [['', '全部'], ...PRIORITIES.map((value) => [value, PRIORITY_LABEL[value]])], filter.priority || '', 'filter-priority')}
      ${chipGroup('完成状态', [['', '全部'], ['no', '未完成'], ['yes', '已完成']], filter.done || '', 'filter-done')}
      ${chipGroup('标签', tags, filter.tagId || '', 'filter-tag')}
      <div class="actions">
        <button class="btn block" data-act="filter-reset">重置筛选</button>
      </div>
      <p class="hint">三组条件同时满足，每组只能选一个。</p>
    </div>`
}

function sortSheet(store) {
  const sort = store.ui.sort || { key: 'manual', dir: 'desc' }
  const items = [
    ['manual', 'desc', '手动顺序'],
    ['priority', 'desc', '优先级 高到低'],
    ['priority', 'asc', '优先级 低到高'],
    ['created', 'desc', '创建时间 新到旧'],
    ['created', 'asc', '创建时间 旧到新'],
    ['updated', 'desc', '修改时间 新到旧'],
    ['updated', 'asc', '修改时间 旧到新'],
  ]
  const rows = items.map(([key, dir, label]) => {
    const on = sort.key === key && (key === 'manual' || sort.dir === dir)
    return `<button class="row pick${on ? ' on' : ''}" data-act="set-sort" data-key="${key}" data-dir="${dir}">
      <span class="row-main">${escape(label)}</span>
      ${on ? `<span class="row-check">${ICON.check}</span>` : ''}
    </button>`
  }).join('')
  return `${header('排序')}<div class="sheet-body"><div class="group">${rows}</div></div>`
}

function hiddenSheet(store) {
  const hidden = store.snapshot.lists
    .filter((list) => list.projectId === store.ui.projectId && list.hidden)
    .sort((a, b) => a.position - b.position)
  const rows = hidden.map((list) => `<div class="row">
    <span class="row-main">${escape(list.name)}</span>
    <span class="row-value">${unfinished(store, list.id)} 项</span>
    <button class="btn small" data-act="show-list" data-id="${list.id}">显示</button>
  </div>`).join('')
  return `${header('已隐藏的列表')}
    <div class="sheet-body">
      ${rows || '<p class="hint">没有被藏起来的列表。列标题右侧的菜单里可以藏。</p>'}
    </div>`
}

function listsSheet(store) {
  const lists = store.snapshot.lists
    .filter((list) => list.projectId === store.ui.projectId)
    .sort((a, b) => a.position - b.position)
  const rows = lists.map((list) => `<button class="row link" data-act="list-actions" data-id="${list.id}">
    <span class="row-main">${escape(list.name)}${list.hidden ? '<i class="muted-tag">已隐藏</i>' : ''}</span>
    <span class="row-value">${unfinished(store, list.id)} 项</span>
    <span class="row-chevron">${ICON.chevronRight}</span>
  </button>`).join('')
  return `${header('管理列表')}
    <div class="sheet-body">
      <div class="group">${rows || '<p class="hint">这个项目还没有列表</p>'}</div>
      <div class="actions"><button class="btn block" data-act="new-list">新建列表</button></div>
    </div>`
}

function listActionsSheet(top, store) {
  const list = listOf(store.snapshot, top.listId)
  if (!list) return header('列表')
  return `${header(list.name, { back: true })}
    <div class="sheet-body">
      <div class="group">
        <button class="row" data-act="rename-list" data-id="${list.id}"><span class="row-main">重命名</span></button>
        <button class="row" data-act="move-list" data-id="${list.id}" data-dir="up"><span class="row-main">往前挪一列</span></button>
        <button class="row" data-act="move-list" data-id="${list.id}" data-dir="down"><span class="row-main">往后挪一列</span></button>
        <button class="row" data-act="hide-list" data-id="${list.id}"><span class="row-main">${list.hidden ? '取消隐藏' : '隐藏此列表'}</span></button>
        <button class="row" data-act="delete-list" data-id="${list.id}"><span class="row-main danger">删除列表和里面的卡片</span></button>
      </div>
      <p class="hint">隐藏只是从这里收起来，卡片不会删。</p>
    </div>`
}

function tagsSheet(store) {
  const rows = store.snapshot.tags.map((tag) => `<div class="tag-row">
    <span class="${tagClass(tag)}">${escape(tag.name)}</span>
    <button class="btn small ghost" data-act="tag-style-open" data-id="${tag.id}">样式</button>
    <button class="btn small ghost danger" data-act="tag-delete" data-id="${tag.id}">删除</button>
    ${store.ui.tagStyleId === tag.id ? tagStylePanel(tag) : ''}
  </div>`).join('')
  return `${header('标签管理')}
    <div class="sheet-body">
      ${rows || '<p class="hint">还没有标签</p>'}
      <div class="field">
        <p class="field-label">新建标签</p>
        <div class="inline-input">
          <input id="tag-name" placeholder="标签名称" maxlength="12" autocomplete="off">
          <button class="btn small" data-act="create-tag">添加</button>
        </div>
      </div>
      <p class="hint">标签只在卡片详情里出现，不铺在卡片上。</p>
    </div>`
}

function tagStylePanel(tag) {
  const swatches = TAG_STYLES.map((style) => `<button class="swatch tag-style-${style}${style === (tag.style || 'blue') ? ' on' : ''}" data-act="tag-style" data-id="${tag.id}" data-style="${style}" aria-label="${style}"></button>`).join('')
  const fonts = [['sans', '默认'], ['song', '宋'], ['kai', '楷'], ['yuan', '圆'], ['mono', '等宽']]
    .map(([font, label]) => `<button class="font-btn tag-font-${font}${font === (tag.font || 'sans') ? ' on' : ''}" data-act="tag-font" data-id="${tag.id}" data-font="${font}">${label}</button>`).join('')
  return `<div class="style-panel"><div class="swatches">${swatches}</div><div class="fonts">${fonts}</div></div>`
}

function tagPickerSheet(top, store) {
  const cardId = top.cardId
  const assigned = new Set(store.snapshot.cardTags.filter((item) => item.cardId === cardId).map((item) => item.tagId))
  const rows = store.snapshot.tags.map((tag) => `<button class="row pick${assigned.has(tag.id) ? ' on' : ''}" data-act="toggle-tag" data-id="${tag.id}">
    <span class="${tagClass(tag)}">${escape(tag.name)}</span>
    ${assigned.has(tag.id) ? `<span class="row-check">${ICON.check}</span>` : ''}
  </button>`).join('')
  const draft = store.ui.tagDraft || { style: 'blue', font: 'sans' }
  const swatches = TAG_STYLES.map((style) => `<button class="swatch tag-style-${style}${style === draft.style ? ' on' : ''}" data-act="tag-draft-style" data-style="${style}" aria-label="${style}"></button>`).join('')
  return `${header('标签', { back: true })}
    <div class="sheet-body">
      <div class="group">${rows || '<p class="hint">还没有标签，先建一个</p>'}</div>
      <div class="field">
        <p class="field-label">新建标签</p>
        <div class="inline-input">
          <input id="tag-name" placeholder="标签名称" maxlength="12" autocomplete="off">
          <button class="btn small" data-act="create-tag" data-card="${cardId}">添加</button>
        </div>
        <div class="swatches">${swatches}</div>
      </div>
    </div>`
}

function detailSheet(top, store, ui) {
  const card = store.snapshot.cards.find((item) => item.id === top.cardId)
  if (!card) return header('任务')
  const list = listOf(store.snapshot, card.listId)
  const project = list ? projectOf(store.snapshot, list.projectId) : null
  const subs = store.snapshot.subtasks.filter((item) => item.cardId === card.id).sort((a, b) => a.position - b.position)
  const doneSubs = subs.filter((item) => item.done).length
  const comments = store.snapshot.comments.filter((item) => item.cardId === card.id)
  const tagIds = new Set(store.snapshot.cardTags.filter((item) => item.cardId === card.id).map((item) => item.tagId))
  const tags = store.snapshot.tags.filter((tag) => tagIds.has(tag.id))
  const due = card.dueAt ? duePresentation(card.dueAt, new Date(), card.done).text : ''

  const pri = PRIORITIES.map((value) => {
    const on = (card.priority || 'normal') === value
    return `<button class="pri-opt${on ? ' on' : ''}" data-act="set-priority" data-id="${card.id}" data-value="${value}">
      <i class="dot" data-pri="${value}"></i>${PRIORITY_LABEL[value]}
    </button>`
  }).join('')

  const subRows = subs.map((sub) => `<div class="sub-item">
    <button class="check${sub.done ? ' on' : ''}" data-act="toggle-sub" data-id="${sub.id}">${sub.done ? ICON.check : ''}</button>
    <span class="sub-text${sub.done ? ' is-done' : ''}">${escape(sub.title)}</span>
    <button class="sub-del" data-act="delete-sub" data-id="${sub.id}" aria-label="删除子任务">${ICON.close}</button>
  </div>`).join('')

  const commentRows = comments.map((comment) => `<div class="comment">
    <time>${escape(commentTime(comment.createdAt))}</time>
    ${comment.body ? `<p>${escape(comment.body)}</p>` : ''}
    ${store.snapshot.images.filter((image) => image.commentId === comment.id)
      .map((image) => `<img alt="" src="data:${escape(image.mime)};base64,${image.dataBase64}">`).join('')}
    <button class="comment-del" data-act="delete-comment" data-id="${comment.id}">删除</button>
  </div>`).join('')

  const images = (ui.commentImages || []).map((image) => `<div class="thumb">
    <img alt="" src="data:${escape(image.mime)};base64,${image.dataBase64}">
    <button data-act="drop-image" data-id="${image.id}" aria-label="移除">${ICON.close}</button>
  </div>`).join('')

  return `${header('任务', { side: `<button class="sheet-side-btn" data-act="card-actions" data-id="${card.id}">${ICON.dots}</button>` })}
    <div class="sheet-body detail-body" data-card="${card.id}">
      <textarea class="detail-title" id="detail-title" rows="1" placeholder="任务标题">${escape(card.title)}</textarea>

      <div class="detail-rows">
        <div class="meta-row">
          <span class="meta-label">完成</span>
          <span class="meta-control">
            <button class="switch${card.done ? ' on' : ''}" data-act="toggle-done" data-id="${card.id}" role="switch" aria-checked="${card.done}"><i></i></button>
          </span>
        </div>
        <div class="meta-row stack">
          <span class="meta-label">优先级</span>
          <div class="pri-seg">${pri}</div>
        </div>
        <button class="meta-row tap" data-act="due" data-id="${card.id}">
          <span class="meta-label">到期</span>
          <span class="meta-control ${card.due ? 'value' : 'placeholder'}">${due ? escape(due) : '设置日期'}</span>
          <span class="row-chevron">${ICON.chevronRight}</span>
        </button>
        <button class="meta-row tap" data-act="move" data-id="${card.id}">
          <span class="meta-label">列表</span>
          <span class="meta-control value">${escape(project ? project.name : '')} · ${escape(list ? list.name : '')}</span>
          <span class="row-chevron">${ICON.chevronRight}</span>
        </button>
        <div class="meta-row stack">
          <span class="meta-label">标签</span>
          <div class="meta-tags">
            ${tags.map((tag) => `<span class="${tagClass(tag)}">${escape(tag.name)}</span>`).join('')}
            <button class="add-chip" data-act="tagpick" data-id="${card.id}">${tags.length ? '编辑' : '+ 标签'}</button>
          </div>
        </div>
      </div>

      <section class="section">
        <h3>子任务${subs.length ? `<span>${doneSubs}/${subs.length}</span>` : ''}</h3>
        ${subRows}
        <div class="inline-input sub-add">
          <input id="sub-input" placeholder="添加子任务" autocomplete="off">
          <button class="btn small" data-act="add-sub" data-id="${card.id}">添加</button>
        </div>
      </section>

      <section class="section">
        <h3>评论</h3>
        ${commentRows || '<p class="hint">还没有评论，写给自己的也可以。</p>'}
        <div class="comment-box">
          <textarea id="comment-input" rows="2" placeholder="写点什么，可以加图片">${escape(ui.commentDraft || '')}</textarea>
          ${images ? `<div class="thumbs">${images}</div>` : ''}
          <div class="comment-actions">
            <label class="attach" aria-label="添加图片">${ICON.camera}<input type="file" accept="image/*" multiple data-file="comment" hidden></label>
            <button class="btn small primary" data-act="send-comment" data-id="${card.id}">发送</button>
          </div>
        </div>
      </section>

      <button class="delete-card" data-act="delete-card" data-id="${card.id}">删除卡片</button>
    </div>`
}

function composerSheet(top, store, ui) {
  const list = listOf(store.snapshot, top.listId || store.ui.listId)
  const project = list ? projectOf(store.snapshot, list.projectId) : null
  return `${header('新建任务')}
    <div class="sheet-body composer-body">
      <textarea id="composer-input" rows="3" placeholder="要做什么？" autocomplete="off">${escape(ui.composerText || '')}</textarea>
      <button class="meta-row tap" data-act="composer-target">
        <span class="meta-label">添加到</span>
        <span class="meta-control value">${escape(project ? project.name : '')} · ${escape(list ? list.name : '')}</span>
        <span class="row-chevron">${ICON.chevronRight}</span>
      </button>
      <button class="btn primary block" data-act="create-card">添加</button>
      <p class="hint">加完可以接着写，列表不会关。</p>
    </div>`
}

function dueSheet(top, store, ui) {
  const card = store.snapshot.cards.find((item) => item.id === top.cardId)
  const draft = ui.dueDraft || timeValue(card?.dueAt)
  return `${header('到期', { back: true })}
    <div class="sheet-body">
      <div class="quick-row">
        <button class="quick" data-act="quick-due" data-value="today">今天 18:00</button>
        <button class="quick" data-act="quick-due" data-value="tomorrow">明天 09:00</button>
        <button class="quick" data-act="quick-due" data-value="monday">下周一 09:00</button>
      </div>
      <div class="field">
        <p class="field-label">日期</p>
        <input type="date" id="due-date" value="${escape(draft.date)}">
      </div>
      <div class="field">
        <p class="field-label">时间</p>
        <input type="time" id="due-time" value="${escape(draft.time || '09:00')}">
      </div>
      <div class="actions">
        <button class="btn block" data-act="save-due">确定</button>
        <button class="btn block text danger" data-act="clear-due">清除到期</button>
      </div>
    </div>`
}

function moveSheet(top, store) {
  const groups = store.snapshot.projects
    .slice().sort((a, b) => a.position - b.position)
    .map((project) => {
      const lists = store.snapshot.lists
        .filter((list) => list.projectId === project.id)
        .sort((a, b) => a.position - b.position)
      if (!lists.length) return ''
      return `<p class="field-label">${escape(project.name)}</p>
        <div class="group">${lists.map((list) => `<button class="row pick" data-act="move-to" data-id="${list.id}">
          <span class="row-main">${escape(list.name)}${list.hidden ? '<i class="muted-tag">已隐藏</i>' : ''}</span>
          <span class="row-value">${unfinished(store, list.id)} 项</span>
        </button>`).join('')}</div>`
    }).join('')
  return `${header(top.target === 'composer' ? '添加到列表' : '移动到', { back: true })}
    <div class="sheet-body">${groups}</div>`
}

function promptSheet(ui) {
  const prompt = ui.prompt
  if (!prompt) return header('输入')
  return `${header(prompt.title)}
    <div class="sheet-body">
      <div class="field">
        <input id="prompt-input" value="${escape(prompt.value || '')}" placeholder="${escape(prompt.placeholder || '')}" maxlength="40" autocomplete="off">
      </div>
      <div class="actions">
        <button class="btn block primary" data-act="prompt-ok">${escape(prompt.okText || '确定')}</button>
      </div>
    </div>`
}

function confirmSheet(ui) {
  const confirm = ui.confirm
  if (!confirm) return header('确认')
  return `${header('确认')}
    <div class="sheet-body">
      <p class="confirm-text">${escape(confirm.text)}</p>
      ${confirm.detail ? `<p class="hint">${escape(confirm.detail)}</p>` : ''}
      <div class="actions">
        <button class="btn block danger-solid" data-act="confirm-ok">${escape(confirm.okText || '删除')}</button>
        <button class="btn block" data-act="close-sheet">取消</button>
      </div>
    </div>`
}

function actionsSheet(top, store) {
  const card = store.snapshot.cards.find((item) => item.id === top.cardId)
  if (!card) return header('操作')
  const pri = PRIORITIES.map((value) => {
    const on = (card.priority || 'normal') === value
    return `<button class="pri-opt${on ? ' on' : ''}" data-act="set-priority" data-id="${card.id}" data-value="${value}">
      <i class="dot" data-pri="${value}"></i>${PRIORITY_LABEL[value]}
    </button>`
  }).join('')
  return `${header('卡片操作', { back: true })}
    <div class="sheet-body">
      <p class="sheet-card-title">${escape(card.title)}</p>
      <div class="field">
        <p class="field-label">优先级</p>
        <div class="pri-seg">${pri}</div>
      </div>
      <div class="group">
        <button class="row link" data-act="due" data-id="${card.id}">
          <span class="row-main">设置到期</span>
          <span class="row-value">${card.dueAt ? '已设置' : '未设置'}</span>
          <span class="row-chevron">${ICON.chevronRight}</span>
        </button>
        <button class="row link" data-act="move" data-id="${card.id}">
          <span class="row-main">移动到其他列表</span>
          <span class="row-chevron">${ICON.chevronRight}</span>
        </button>
        <button class="row" data-act="nudge-card" data-id="${card.id}" data-dir="up">
          <span class="row-main">在同一列里往上</span>
        </button>
        <button class="row" data-act="nudge-card" data-id="${card.id}" data-dir="down">
          <span class="row-main">在同一列里往下</span>
        </button>
        <button class="row" data-act="toggle-card" data-id="${card.id}">
          <span class="row-main">${card.done ? '标记为未完成' : '标记为完成'}</span>
        </button>
      </div>
      <div class="actions">
        <button class="btn block danger" data-act="delete-card" data-id="${card.id}">删除卡片</button>
      </div>
    </div>`
}

function settingsSheet(store) {
  const settings = store.settings
  const last = store.lastSyncAt ? commentTime(store.lastSyncAt) : '还没同步过'
  const state = store.syncing ? '同步中…' : (store.syncError ? store.syncError : (settings.base ? '已连接' : '仅本地'))
  return `${header('设置与同步')}
    <div class="sheet-body">
      <p class="field-label">服务器</p>
      <div class="field">
        <input id="set-base" value="${escape(settings.base)}" placeholder="https://kevinxia.online" autocomplete="off" spellcheck="false" inputmode="url">
      </div>
      <div class="field">
        <input id="set-token" value="${escape(settings.token)}" placeholder="连接 token" autocomplete="off" spellcheck="false">
      </div>
      <button class="btn block primary" data-act="save-connection">保存并连接</button>
      <p class="hint">填域名就行，不用带 /m。token 和 PC 插件里那串一致。连上后以服务器为准，这台手机上的演示数据会被替换。</p>

      <p class="field-label">状态</p>
      <div class="group">
        <div class="row"><span class="row-main">当前</span><span class="row-value">${escape(state)}</span></div>
        <div class="row"><span class="row-main">最近同步</span><span class="row-value">${escape(last)}</span></div>
        <div class="row"><span class="row-main">待发送</span><span class="row-value">${store.queue.length} 条改动</span></div>
      </div>
      <button class="btn block" data-act="sync-now">立即同步</button>

      <p class="field-label">备份</p>
      <button class="btn block" data-act="backup-now">立即备份到邮箱</button>
      <label class="btn block file">导入备份文件<input type="file" accept=".db,application/octet-stream" data-file="import" hidden></label>
      <p class="hint">导入会换掉服务器上的全部看板，还没同步的改动也会丢。</p>

      <p class="field-label">本地</p>
      <button class="btn block danger" data-act="clear-local">清空本地数据</button>
      <p class="hint">只删这台手机上存的一份，服务器上的不动。下次打开重新从服务器拉。</p>
      <p class="hint center">看板移动端 0.1.0</p>
    </div>`
}
