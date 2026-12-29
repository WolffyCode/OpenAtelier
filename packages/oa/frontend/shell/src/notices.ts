import { element as el, icon, position } from '@openatelier/frontend-ui-base'
import { button, type Panels } from './panel.ts'
import type { Layout } from './layout.ts'

type Notice = { id: string; title: string; event: string; time: number; attention: boolean; read: boolean }

export function notices(host: {
  get(): Layout
  panels: Panels
  mute(): void
  update(): void
  reveal(id: string): void
}) {
  const queue: Notice[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let ticker: HTMLElement | undefined
  let render: (() => void) | undefined
  function clear() {
    clearTimeout(timer)
    ticker?.remove()
    ticker = undefined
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
    host.update()
  }
  function push(id: string, title: string, event: string) {
    const attention = event === '等你批准' || event === '出错'
    const previous = queue.findIndex(item => !item.read && item.id === id)
    if (previous >= 0) queue.splice(previous, 1)
    const item = { id, title, event, attention, time: Date.now(), read: false }
    queue.unshift(item)
    if (queue.length > 200) queue.length = 200
    host.update()
    render?.()
    clear()
    if (host.get().muted || render) return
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
    const box = el('section', 'oa-panel')
    box.style.height = 'min(560px,100dvh - 88px)'
    const list = el('div', 'oa-notice-list')
    const filters = el('div', 'oa-notice-filters')
    const mute = button('勿扰', () => { host.mute(); render?.() }, undefined, 'oa-notice-dnd')
    const read = button('全部已读', () => {
      for (const item of queue) item.read = true
      host.update()
      render?.()
    }, 'actions/checked')
    box.append(el('header', '', '通知中心', mute, read, button('关闭', panels.close, 'general/close')), filters, list)
    let mode = '全部'
    const labels = ['全部', '未读', '等你处理']
    render = () => {
      mute.textContent = host.get().muted ? '勿扰已开启' : '勿扰'
      filters.replaceChildren(...labels.map((label) => {
        const node = button(label, () => { mode = label; render?.() }, undefined, 'oa-notice-chip')
        node.setAttribute('aria-pressed', String(label === mode))
        return node
      }))
      const shown = queue.filter(n => mode === '全部' || (mode === '未读' ? !n.read : n.attention && !n.read))
      list.replaceChildren(...shown.map((n) => {
        const row = el('div', 'oa-notice-row', el('span', 'oa-notice-kind', icon(n.attention ? 'status/warning' : 'status/success')),
          el('div', 'oa-notice-titleLine', el('span', 'oa-notice-rowTitle', n.title), el('span', 'oa-notice-event', n.event),
            el('span', 'oa-notice-time', new Date(n.time).toLocaleTimeString())))
        row.dataset.tone = n.attention ? 'attention' : 'success'
        row.toggleAttribute('data-read', n.read)
        row.tabIndex = 0
        row.onclick = () => go(n)
        row.onkeydown = (event) => { if (event.key === 'Enter') go(n) }
        return row
      }))
      if (!shown.length) list.append(el('div', 'oa-muted', '没有通知'))
    }
    render()
    panels.open('oa:app.notifications', box, anchor, () => { render = undefined })
  }
  return { push, mark, show, unread, dispose: clear }
}
