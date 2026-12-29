import type { AgentHistory, LayoutSnapshot } from '@openatelier/contracts-backend'
import {
  mountCanvas, type CanvasOptions, type CanvasController, type CanvasMode, type TabRecord,
} from '@openatelier/frontend-canvas'
import { element as el, icon, menu, projectColorOf, projectColorVar, toast } from '@openatelier/frontend-ui-base'
import { BAR_BUTTON_IDS as ids } from './bar-layout.ts'
import { active, openTabs, patchTabs, updateBoard, type Layout } from './layout.ts'
import { button, panels } from './panel.ts'
import { boardPicker } from './boards.ts'
import { bars } from './bars.ts'
import { changeMode } from './design.ts'
import { search } from './search.ts'
import { commands, modes } from './commands.ts'
import { notices } from './notices.ts'

export { shellStyles } from './styles.ts'
export { parseLayout, LayoutWriter, type Layout } from './layout.ts'

type Chat = {
  mount: CanvasOptions['mount']
  tiles: CanvasOptions['tiles']
  links: CanvasOptions['links']
  reconcile(tabs: TabRecord[]): void
  history(): Promise<AgentHistory>
  openChild(parent: TabRecord, agent: AgentHistory['agents'][number]): boolean
}
type Options = {
  scope: Pick<LayoutSnapshot, 'instanceId' | 'workspaceId'>
  layout: Layout
  change(layout: Layout): void
  chat: Chat
  navigate(tab: TabRecord | undefined): void
}

/** The shell owns the visible board and its chrome. Component lifetimes span canvas changes. */
export function mountShell(root: HTMLElement, options: Options) {
  let doc = options.layout
  const stage = el('div', 'oa-stage')
  const frame = el('main', 'oa-window', stage)
  root.append(frame)
  const layers = panels(frame)
  const selector = el('button', 'oa-cv-button')
  const titles = new Map<string, string>()
  const states = new Map<string, string>()
  const get = () => doc
  const board = () => active(doc)
  let canvas: CanvasController
  let zoomValue: HTMLElement | undefined
  const memory = { group: 0, query: '' }
  function tone(color: string) {
    const value = projectColorVar(projectColorOf(color))
    document.documentElement.style.setProperty('--oa-canvas-tone', value)
    frame.style.setProperty('--oa-canvas-color', value)
  }
  function focused() {
    const { cards, focus } = board().canvas
    const card = cards.find(item => item.id === focus)
    return card?.tabs.find(tab => tab.id === card.selected)
  }
  function set(next: Layout, save = true) {
    if (doc === next) return
    const before = board().canvas
    doc = next
    const current = board().canvas
    if (save) options.change(doc)
    if (before.color !== current.color) tone(current.color)
    if (before.id !== current.id) {
      layers.close()
      if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
        stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 })
      }
    }
    options.chat.reconcile(openTabs(doc))
    chrome.draw()
    if (zoomValue) zoomValue.textContent = Math.round(current.camera.zoom * 100) + '%'
    canvas?.sync(current)
    options.navigate(focused())
  }
  function change(patch: Partial<ReturnType<typeof board>>) {
    set(updateBoard(doc, doc.selected, item => ({ ...item, ...patch })))
  }
  function reveal(tabId: string) {
    for (const item of doc.boards) {
      const card = item.canvas.cards.find(c => c.tabs.some(tab => tab.id === tabId))
      if (!card) continue
      if (doc.selected !== item.canvas.id) set({ ...doc, selected: item.canvas.id })
      canvas.reveal(card.id, tabId)
      return
    }
    toast('卡片已关闭')
  }
  const center = notices({
    key: 'oa:app.notices/' + JSON.stringify([options.scope.instanceId, options.scope.workspaceId]),
    get, panels: layers, mute: () => set({ ...doc, muted: !doc.muted }),
    update: () => chrome.draw(), reveal,
  })
  const picker = boardPicker({ get, set, tone, selector, panels: layers, mark: center.mark })
  function select() {
    if (layers.name === 'oa:canvas.list') layers.close()
    else picker.list()
  }
  selector.onclick = select
  selector.oncontextmenu = (event) => { event.preventDefault(); event.stopPropagation(); select() }
  function mode(next: CanvasMode) {
    void changeMode({ get, set, panels: layers }, doc.selected, next)
  }
  function zoom(anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect()
    const current = board().canvas
    const locked = current.mode !== 'free'
    const reason = locked ? '只有无限画布能缩放' : undefined
    const outside = current.mode === 'fixed' ? '卡都在这一屏上' : undefined
    const noFocus = current.focus ? undefined : '没有焦点卡'
    const decrease = button('缩小', () => canvas.command('zoomOut'), 'oi/general/zoomOut', 'oa-zoom-step')
    const increase = button('放大', () => canvas.command('zoomIn'), 'oi/general/zoomIn', 'oa-zoom-step')
    zoomValue = el('div', 'oa-zoom-value', Math.round(current.camera.zoom * 100) + '%')
    const header = el('div', 'oa-zoom-bar', decrease, zoomValue, increase)
    header.setAttribute('aria-disabled', String(locked))
    decrease.disabled = increase.disabled = locked
    const reach = { free: '', right: '上下到窗口为止', down: '左右到窗口为止', fixed: '画布就是这一屏' }
    anchor.setAttribute('aria-expanded', 'true')
    menu({ x: rect.left, y: rect.bottom, minWidth: 248, header, onClose: () => {
      anchor.setAttribute('aria-expanded', 'false')
      zoomValue = undefined
    }, items: [
      { label: '看全部', shortcut: '⇧⌘1', disabled: locked, note: reason, icon: 'image/fitContent', run: () => canvas.command('fitAll') },
      { label: '对准焦点卡', shortcut: '⇧⌘2', icon: 'general/locate', disabled: !!(outside ?? noFocus),
        note: outside ?? noFocus, run: () => canvas.command('revealFocused') },
      { label: '回到 100%', shortcut: '⇧⌘0', icon: 'general/refresh', disabled: locked, note: reason,
        run: () => canvas.command('actualSize') },
      null, { label: '画布模式', heading: true }, ...modes.map(item => ({
        label: item.label, icon: item.glyph, checked: current.mode === item.mode, run: () => mode(item.mode),
        note: current.mode === item.mode ? undefined : reach[item.mode],
      })),
    ] })
  }
  function find(tab?: TabRecord, anchor?: HTMLElement) {
    search({
      panels: layers, memory, board, actions: keys.actions, history: options.chat.history,
      title: t => t.name || titles.get(t.id) || (t.kind === 'oa:chat' ? '新对话' : '新增页签'),
      reveal: (card, id) => canvas.reveal(card, id),
      open: (agent, target, separate) => {
        const tab = focused()
        if (!separate && !target && tab && options.chat.openChild(tab, agent)) return
        canvas.open({ id: target?.id, kind: 'oa:chat', target: { ...options.scope, agentId: agent.id } })
      },
    }, tab || anchor ? 0 : memory.group, tab, anchor)
  }
  const chrome = bars(frame, {
    board, change, selector, get, set, panels: layers,
    mark: () => doc.boards.filter(b => b.canvas.id !== doc.selected).map(b => center.mark(b.canvas.id)).find(Boolean),
    unread: center.unread,
    invoke(id, anchor) {
      if (anchor.getAttribute('aria-expanded') === 'true') { layers.close(); return }
      switch (id) {
        case ids.zoom: zoom(anchor); break
        case ids.minimap: canvas.command('minimap'); break
        case ids.notifications: center.show(anchor); break
        case ids.settings: chrome.edit(); break
        case ids.sessions: find(undefined, anchor); break
        case ids.search: find(); break
        case ids.newSession: canvas.open(); break
      }
    },
  })
  const keys = commands({
    invoke: name => canvas.command(name),
    create: () => picker.create(), remove: () => picker.remove(board()), select,
    search: () => find(), history: () => find(), newChat: () => canvas.open(),
    toggle: chrome.toggle, settings: chrome.edit, mode,
  })
  tone(board().canvas.color)
  options.chat.reconcile(openTabs(doc))
  canvas = mountCanvas(stage, {
    canvas: board().canvas,
    change: value => change({ canvas: value }),
    mount: options.chat.mount,
    tiles: options.chat.tiles,
    links: options.chat.links,
    history: tab => find(tab),
    barsHidden: () => board().hidden,
    extraMenu: () => [...chrome.extra()],
  })
  return {
    patch(ids: ReadonlySet<string>, patch: Partial<TabRecord>) { set(patchTabs(doc, ids, patch)) },
    status(ids: ReadonlySet<string>, title: string, status: string) {
      const id = ids.values().next().value
      if (!id) return
      canvas?.status(ids, title, status)
      const prior = states.get(id)
      for (const tab of ids) { titles.set(tab, title); states.set(tab, status) }
      if (prior === '等你批准' && prior !== status) center.settle(ids)
      if (status === prior || (document.hasFocus() && ids.has(focused()?.id ?? ''))) return
      if (status === '等你批准' || status === '出错') center.push(id, title, status)
      else if (!status && prior === '执行中') center.push(id, title, '已完成')
    },
    restore(next: Layout) { set(next, false) },
    navigate(tab: Partial<TabRecord>) {
      if (tab.target) {
        const target = tab.target
        if (target.instanceId !== options.scope.instanceId || target.workspaceId !== options.scope.workspaceId) {
          toast('对话不属于当前工作区')
          return
        }
        if (focused()?.target?.agentId === target.agentId) return
        const existing = openTabs(doc).find(t => t.target?.agentId === target.agentId)
        if (existing) return reveal(existing.id)
      }
      canvas.open(tab)
    },
    dispose() {
      layers.close()
      document.dispatchEvent(new Event('oa:menu.dismiss'))
      document.dispatchEvent(new Event('oa:dialog.dismiss'))
      center.dispose()
      keys.dispose()
      chrome.dispose()
      canvas.dispose()
      frame.remove()
    },
  }
}
