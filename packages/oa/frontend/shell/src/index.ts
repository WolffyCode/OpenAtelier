import { points } from '@openatelier/contracts-plugin'
import type { PluginHost, PluginWindow } from '@openatelier/frontend-plugin-kernel'
import { BackendError, openTabs, type PluginManagement } from '@openatelier/contracts-backend'
import {
  mountCanvas, type CanvasController, type CanvasMode, type TabRecord,
} from '@openatelier/frontend-canvas'
import { element as el, icon, menu, projectColorOf, projectColorVar, toast } from '@openatelier/frontend-ui-base'
import { BAR_BUTTON_IDS as ids } from './bar-layout.ts'
import { openTab } from './open.ts'
import { active, layoutOverflow, patchTabs, updateBoard, type Layout } from './layout.ts'
import { button, panels } from './panel.ts'
import { boardPicker } from './boards.ts'
import { bars } from './bars.ts'
import { changeMode } from './design.ts'
import { search } from './search.ts'
import { face, groups, contributedCommands } from './extensions.ts'
import { commands, modes } from './commands.ts'
import { PluginSettings } from './plugin-settings.ts'
import { notices } from './notices.ts'

export { shellStyles } from './styles.ts'
export { parseLayout, LayoutWriter, type Layout } from './layout.ts'

type Options = {
  scope: Omit<NonNullable<TabRecord['target']>, 'agentId'>
  layout: Layout
  change(layout: Layout): void
  management: PluginManagement
  plugins: PluginHost
  navigate(tab: TabRecord | undefined): void
}

/** The shell owns the visible board and its chrome. Component lifetimes span canvas changes. */
export function mountShell(root: HTMLElement, options: Options) {
  const { plugins } = options
  let doc = options.layout
  const stage = el('div', 'oa-stage')
  const frame = el('main', 'oa-window', stage)
  root.append(frame)
  const layers = panels(frame)
  const model = new PluginSettings(options.management)
  void model.follow()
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
  function set(next: Layout) {
    if (doc === next) return
    const error = layoutOverflow(next)
    if (error) {
      toast(error.message)
      return
    }
    publish(next)
  }
  function publish(next: Layout, save = true) {
    if (doc === next) return
    const previousFocus = focused()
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
    if (focused()?.id !== previousFocus?.id || focused()?.target !== previousFocus?.target) extensions.sync()
    plugins.reconcile(openTabs(doc))
    chrome.draw()
    if (zoomValue) zoomValue.textContent = Math.round(current.camera.zoom * 100) + '%'
    canvas?.sync(current)
    options.navigate(focused())
  }
  function change(patch: Partial<ReturnType<typeof board>>) {
    set(updateBoard(doc, doc.selected, item => ({ ...item, ...patch })))
  }
  function open(request: Parameters<typeof openTab>[1], destination?: string) {
    let opened
    try {
      opened = openTab(doc, request, canvas.area(), destination)
    } catch (error) {
      if (error instanceof BackendError && error.code === 'oa:error.overflow') toast(error.message)
      throw error
    }
    publish(opened.layout)
    reveal(opened.id)
    return opened.id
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
  const picker = boardPicker({ get, set, tone, selector, panels: layers, mark: center.mark, unfinished: plugins.unfinished })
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
  function available(id: string) {
    if (id === ids.newSession) return !!plugins.at(points.newChat, focused()).length
    if (id === ids.sessions) return !!plugins.at(points.chatModel).length
    return true
  }
  function newChat() {
    if (!available(ids.newSession)) return
    void plugins.dispatch(points.newChat, { tab: focused() }).catch(() => toast('新会话未打开'))
  }
  function find(tab?: TabRecord, anchor?: HTMLElement) {
    search({
      panels: layers, memory, board, glyph: plugins.glyph,
      actions: [...keys.actions.filter(action => available(action.id)), ...extensions.current()],
      history: available(ids.sessions) ? plugins.history : undefined,
      extensions: groups(plugins, focused(), layers.close),
      title: t => t.name || titles.get(t.id) || plugins.tiles().find(tile => tile.kind === t.kind)?.label || '新增页签',
      reveal: (card, id) => canvas.reveal(card, id),
      open: (agent, target, separate) => {
        const tab = focused()
        if (!separate && !target && tab && plugins.openChild(tab, agent)) return
        open({ kind: 'oa:chat', target: { ...options.scope, agentId: agent.id } }, target?.id)
      },
    }, tab || anchor ? 0 : memory.group, tab, anchor)
  }
  const chrome = bars(frame, {
    board, change, selector, get, set, panels: layers, available, tileGlyph: () => plugins.tiles()[0]?.glyph ?? 'general/layout',
    management: {
      model, retry: plugins.retry, failed: plugins.failed,
      count(id) {
        return doc.boards.reduce((sum, item) => sum + item.canvas.cards.filter(card =>
          card.tabs.some(tab => tab.kind === id || tab.kind.startsWith(id + '.'))).length, 0)
      },
    },
    extensions: () => plugins.at(points.bars, focused()).map(face),
    pages: () => plugins.at(points.settings, focused()).map(item => ({
      ...face(item), signal: item.signal, mount: root => plugins.renderExtension(root, item),
    })),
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
        case ids.newSession: newChat(); break
        default: {
          const item = plugins.at(points.bars, focused()).find(entry => entry.contribution.id === id)
          if (item) plugins.invoke(item, { tab: focused() })
        }
      }
    },
  })
  const keys = commands({
    invoke: name => canvas.command(name),
    create: () => picker.create(), remove: () => picker.remove(board()), select,
    search: () => find(), history: () => find(), newChat,
    toggle: chrome.toggle, settings: chrome.edit, mode,
  })
  const extensions = contributedCommands(plugins, keys.registry, focused)
  const host: PluginWindow = {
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
    current: focused,
    open,
    notify: message => toast(message),
    publish(id, title, message) { center.push(id, title, message) },
    dialog(title, mount) {
      const root = el('div', 'oa-plugin-body')
      const close = button('关闭', layers.close, 'general/close')
      const box = el('section', 'oa-panel', el('header', '', title, close), root)
      const component = mount(root)
      layers.open('oa:app.dialog', box, undefined, () => component.dispose())
    },
  }
  const detach = plugins.attach(host, () => {
    document.dispatchEvent(new Event('oa:menu.dismiss'))
    if (layers.name !== 'oa:canvas.design') layers.close()
    extensions.sync()
    chrome.draw(true)
    if (layers.name === 'oa:canvas.design') layers.box?.dispatchEvent(new Event('oa:settings.refresh'))
    canvas?.refreshExtensions()
  })
  tone(board().canvas.color)
  plugins.reconcile(openTabs(doc))
  canvas = mountCanvas(stage, {
    canvas: board().canvas,
    change: value => change({ canvas: value }),
    mount: plugins.mount,
    unfinished: plugins.unfinished,
    get tiles() { return plugins.tiles() },
    links: plugins.links,
    history: tab => find(tab),
    barsHidden: () => board().hidden,
    menu: (card, tab) => plugins.menus(tab ? points.tabMenu : points.cardMenu,
      tab ?? card.tabs.find(item => item.id === card.selected)),
    extraMenu: () => [...plugins.menus(points.canvasMenu, focused()), ...chrome.extra()],
    shortcut: keys.shortcut,
  })
  return {
    restore(next: Layout) { publish(next, false) },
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
      if (tab.target) open({ ...tab, kind: 'oa:chat' })
      else newChat()
    },
    dispose() {
      model.dispose()
      detach()
      layers.close()
      document.dispatchEvent(new Event('oa:menu.dismiss'))
      document.dispatchEvent(new Event('oa:dialog.dismiss'))
      center.dispose()
      extensions.clear()
      keys.dispose()
      chrome.dispose()
      canvas.dispose()
      frame.remove()
    },
  }
}
