import { element as el, icon, position } from '@openatelier/frontend-ui-base'
import { button, type Panels } from './panel.ts'
import type { Layout } from './layout.ts'

type Notice = { id: string; title: string; event: string; time: number; attention: boolean; read: boolean }
const filters = { all: '全部', action: '要你处理', unread: '未读' } as const
type Filter = keyof typeof filters

/** Keep read notices for seven days. A pending decision must be supplied by the current observation. */
export function retained(items: Notice[], now: number) {
  const eligible = items.filter(n => !n.attention && (!n.read || now - n.time < 7 * 86400_000))
  const unread = eligible.filter(n => !n.read).slice(0, 500)
  return [...unread, ...eligible.filter(n => n.read).slice(0, 500 - unread.length)].sort((a, b) => b.time - a.time)
}

function stored(name: string) {
  try {
    const values = JSON.parse(localStorage.getItem(name) ?? '[]') as Notice[]
    if (!Array.isArray(values)) return []
    return retained(values.filter(n => n && typeof n.id === 'string' && typeof n.title === 'string' &&
      typeof n.event === 'string' && typeof n.read === 'boolean' && Number.isSafeInteger(n.time)), Date.now())
  } catch { return [] }
}

export function notices(host: {
  get(): Layout
  key: string
  panels: Panels
  mute(): void
  update(): void
  reveal(id: string): void
}) {
  const queue = stored(host.key)
  let timer: ReturnType<typeof setTimeout> | undefined
  let ticker: HTMLElement | undefined
  let render: (() => void) | undefined
  function clear() {
    clearTimeout(timer)
    ticker?.remove()
    ticker = undefined
  }
  function publish() {
    host.update()
    render?.()
    try {
      localStorage.setItem(host.key, JSON.stringify(retained(queue, Date.now())))
    } catch {
      // The center stays available when a private browser disallows device storage.
    }
  }
  function unread() {
    const items = queue.filter(item => !item.read)
    return { count: items.length, attention: items.some(item => item.attention) }
  }
  function mark(canvasId: string) {
    const board = host.get().boards.find(b => b.canvas.id === canvasId)
    const items = queue.filter(n => !n.read && board?.canvas.cards.some(c => c.tabs.some(tab => tab.id === n.id)))
    if (items.some(item => item.attention)) return 'action'
    if (items.length) return 'info'
  }
  function go(item: Notice) {
    item.read = true
    clear()
    host.panels.close()
    host.reveal(item.id)
    publish()
  }
  function settle(ids: ReadonlySet<string>) {
    const attention = queue.find(n => n.attention && ids.has(n.id))
    if (!attention) return
    queue.splice(queue.indexOf(attention), 1)
    clear()
    publish()
  }
  function push(id: string, title: string, event: string) {
    const attention = event === '等你批准'
    const previous = queue.findIndex(item => !item.read && item.id === id && item.attention === attention)
    if (previous >= 0) queue.splice(previous, 1)
    const item = { id, title: title.slice(0, 256), event, attention, time: Date.now(), read: false }
    queue.unshift(item)
    if (queue.length > 500) {
      const remove = queue.findLastIndex(n => n.read && !n.attention)
      queue.splice(remove < 0 ? queue.findLastIndex(n => !n.attention) : remove, 1)
    }
    publish()
    clear()
    if ((host.get().muted && !attention) || render) return
    const bell = document.querySelector('[data-id="oa:app.notifications"]')
    if (!bell) return
    const rect = bell.getBoundingClientRect()
    ticker = el('div', 'oa-bell-line', el('span', 'oa-bell-dot'), el('span', 'oa-bell-title', title),
      el('span', 'oa-bell-event', event), icon('general/chevronRight', 12))
    ticker.setAttribute('role', 'status')
    ticker.dataset.level = attention ? 'action' : 'info'
    ticker.onclick = () => go(item)
    ticker.style.position = 'fixed'
    ticker.style.zIndex = '9400'
    document.body.append(ticker)
    position(ticker, rect.left < innerWidth / 2 ? rect.right + 4 : rect.left - 4 - ticker.offsetWidth, rect.top)
    timer = setTimeout(clear, 5000)
  }
  function show(anchor: HTMLElement) {
    clear()
    const { panels } = host
    const box = el('section', 'oa-panel oa-notice-center')
    box.dataset.oaNoticeCenter = ''
    const list = el('div', 'oa-notice-list')
    const controls = el('div', 'oa-notice-filters')
    const count = el('span', 'oa-notice-unread')
    const toggle = () => { host.mute(); render?.() }
    const mute = button('勿扰', toggle, undefined, 'oa-notice-dndSwitch')
    mute.setAttribute('role', 'switch')
    mute.replaceChildren(el('span'))
    const dnd = el('span', 'oa-notice-dnd', '勿扰', mute)
    const detail = el('div', 'oa-notice-dndBar', icon('general/hide'), el('span', 'oa-notice-dndText',
      el('b', '', '勿扰开着'), el('span', '', '只有要你处理的会滚出来，别的只记数')),
    button('关掉', toggle, undefined, 'oa-notice-link'))
    const read = () => {
      for (const item of queue) item.read = true
      publish()
    }
    const undo = el('div', 'oa-notice-undo')
    undo.hidden = true
    function remove(items: Notice[]) {
      if (!items.length) return
      for (const item of items) queue.splice(queue.indexOf(item), 1)
      undo.hidden = false
      undo.replaceChildren(icon('general/delete'), '已清掉 ' + items.length + ' 条读过的',
        button('撤销', () => {
          undo.hidden = true
          queue.push(...items)
          queue.sort((a, b) => b.time - a.time)
          publish()
        }, undefined, 'oa-notice-link'))
      publish()
    }
    const footer = el('footer', 'oa-notice-footer', button('全部标为已读', read),
      button('清掉已读', () => remove(queue.filter(n => n.read && !n.attention))))
    box.append(el('header', '', el('span', 'oa-notice-title', '通知'), count, el('span', 'oa-notice-grow'),
      button('全部标为已读', read, 'actions/checked'), button('关', panels.close, 'general/close')),
    controls, detail, list, undo, footer)
    let mode: Filter = 'all'
    const subset = (filter: Filter) => queue.filter(n => filter === 'all' || (filter === 'unread' ? !n.read : n.attention))
    function row(n: Notice) {
      const title = el('div', 'oa-notice-titleLine', el('span', 'oa-notice-rowTitle', n.title), el('span', 'oa-notice-event', n.event))
      const line = el('div', 'oa-notice-row', el('span', 'oa-notice-kind', icon(n.attention ? 'status/warning' : 'status/success')),
        title, el('span', 'oa-notice-time', new Date(n.time).toLocaleTimeString()))
      const tools = el('span', 'oa-notice-hoverButtons')
      tools.onclick = event => event.stopPropagation()
      if (!n.read) tools.append(button('标为已读', () => { n.read = true; publish() }, 'actions/checked'))
      if (!n.attention) tools.append(button('清掉', () => remove([n]), 'general/close'))
      line.append(tools)
      line.dataset.tone = n.attention ? 'attention' : 'success'
      line.toggleAttribute('data-read', n.read)
      line.tabIndex = 0
      line.onclick = () => go(n)
      line.onkeydown = (event) => { if (event.key === 'Enter' && event.target === line) go(n) }
      return line
    }
    render = () => {
      const total = unread().count
      count.textContent = total ? total + ' 条未读' : ''
      mute.setAttribute('aria-checked', String(host.get().muted))
      detail.hidden = !host.get().muted
      controls.replaceChildren(...(Object.keys(filters) as Filter[]).map((key) => {
        const node = button(filters[key], () => { mode = key; render?.() }, undefined, 'oa-notice-chip')
        node.dataset.filter = key
        node.setAttribute('aria-pressed', String(key === mode))
        node.append(el('span', 'oa-notice-chipCount', String(subset(key).length)))
        return node
      }), dnd)
      list.replaceChildren()
      const today = new Date().toDateString()
      const shown = subset(mode)
      for (const [group, text] of [['action', '要你处理'], ['today', '今天'], ['earlier', '更早']] as const) {
        const items = shown.filter(n => n.attention ? group === 'action' :
          group !== 'action' && (new Date(n.time).toDateString() === today) === (group === 'today'))
        if (!items.length) continue
        const heading = el('div', 'oa-notice-groupHead', text)
        heading.dataset.group = group
        if (group === 'action') heading.append(el('small', 'oa-notice-groupNote', '处理完才会收走'))
        list.append(heading, ...items.map(row))
      }
      if (!shown.length) list.append(el('div', 'oa-notice-empty', icon('toolwindows/notifications', 24),
        el('b', '', '没有新通知'), el('span', '', 'agent 回了话、要你批准、在后台开了卡，都会到这里。')))
    }
    render()
    panels.open('oa:app.notifications', box, anchor, () => { render = undefined })
  }
  return { push, settle, mark, show, unread, dispose: clear }
}
