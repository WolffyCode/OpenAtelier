import { aboutPage, points } from '@openatelier/contracts-plugin'
import type { MarkWatcher, PluginHost, PluginWindow } from '@openatelier/frontend-plugin-kernel'
import { methods, type Edit, type LayoutFeed, type LayoutView } from '@openatelier/contracts-backend'
import {
  closeCard, mountCanvas, patchCard, tabAt, withoutTab, type CanvasController, type TabRecord,
} from '@openatelier/frontend-canvas'
import { element as el, projectColorOf, projectColorVar, toast } from '@openatelier/frontend-ui-base'
import { BAR_BUTTON_IDS as ids } from './bar-layout.ts'
import { composeLayout, startingView, viewOf } from './compose.ts'
import { editsBetween } from './edits.ts'
import { equal } from './equal.ts'
import { openTab } from './open.ts'
import { active, openTabs, patchTabs, updateBoard, type Board, type Layout } from './layout.ts'
import { button, panels } from './panel.ts'
import { boardMark, boardPicker } from './boards.ts'
import { bars } from './bars.ts'
import { search } from './search.ts'
import { face, groups, contributedCommands } from './extensions.ts'
import { commands } from './commands.ts'
import { zoomMenu } from './zoom-menu.ts'
import { canvasPlugin, designPage } from './canvas-plugin.ts'
import type { DesignChoice } from './design.ts'
import { chatCommands, type ChatServices, type Uploaded } from './chat.ts'
import { notices } from './notices.ts'

export type { ChatServices } from './chat.ts'
export { followReplacement } from './replace.ts'
export { shellStyles } from './styles.ts'
export { isClient } from './commands.ts'

type Options = {
  /** The shared records when the page opens. Later ones arrive through receive(). */
  feed: LayoutFeed
  /** Where the user last looked, in any window. */
  view: LayoutView | null
  /** Take the edits of one action. The records they lead to come back through receive() before this returns. */
  edit(edits: readonly Edit[]): void
  /** Resolves once every edit made here is stored. */
  save(): Promise<void>
  /** The user looks at something else. This is not data. */
  remember(view: LayoutView): void
  plugins: PluginHost
  chat?: ChatServices
  navigate(tab: TabRecord | undefined): void
}

/** Publish once so a model never sees a partially closed set of tabs. */
export function closeTabs(doc: Layout, ids: ReadonlySet<string>): Layout {
  let next = doc
  for (const board of doc.boards) {
    let canvas = board.canvas
    for (const id of ids) {
      const match = tabAt(canvas, id)
      if (!match) continue
      const remaining = withoutTab(match.card, id)
      canvas = remaining ? patchCard(canvas, match.card.id, remaining) : closeCard(canvas, match.card)
    }
    if (canvas !== board.canvas) next = updateBoard(next, canvas.id, item => ({ ...item, canvas }))
  }
  return next
}

/** Restore only this board's live tabs. Replaying model events would also replay notifications. */
export function restoreTabStatus(
  board: Board, canvas: Pick<CanvasController, 'status'>,
  titles: ReadonlyMap<string, string>, states: ReadonlyMap<string, string>,
) {
  for (const card of board.canvas.cards) {
    for (const { id } of card.tabs) {
      const title = titles.get(id)
      if (title !== undefined) canvas.status(new Set([id]), title, states.get(id)!)
    }
  }
}

/** The shell owns the visible board and its chrome. Component lifetimes span canvas changes. */
export function mountShell(root: HTMLElement, options: Options) {
  const { plugins } = options
  let { feed } = options
  let doc = composeLayout(feed, options.view ?? startingView)
  let view = viewOf(doc)
  const stage = el('div', 'oa-stage')
  const frame = el('main', 'oa-window', stage)
  root.append(frame)
  const layers = panels(frame)
  const selector = el('button', 'oa-cv-button')
  const uploads = new Map<string, Uploaded>()
  const titles = new Map<string, string>()
  const states = new Map<string, string>()
  const get = () => doc
  const board = () => active(doc)
  let canvas: CanvasController
  let openedZoom: ReturnType<typeof zoomMenu> | undefined
  // A plugin's layer decides itself what a change of plugins means for it. The panels of this window just close.
  let covering: AbortSignal | undefined
  const memory = { group: 0, query: '' }
  const choice: DesignChoice = { canvas: undefined }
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
  /** Only what the user does here comes through this. It splits into shared data and this window's own view. */
  function set(next: Layout) {
    if (doc === next) return
    const before = view
    const edits = editsBetween(feed.records, doc, next)
    view = viewOf(next)
    if (edits.length) {
      try { options.edit(edits) } catch (error) {
        view = before
        throw error
      }
    } else draw(next)
    if (!equal(before, view)) options.remember(view)
  }
  /** Records from the backend, or this window's edits already applied to them. Drawing them writes nothing back. */
  function receive(next: LayoutFeed) {
    feed = next
    const layout = composeLayout(feed, view, doc)
    view = viewOf(layout)
    draw(layout)
  }
  function draw(next: Layout) {
    const previousFocus = focused()
    const before = board().canvas
    doc = next
    const current = board().canvas
    if (before.color !== current.color) tone(current.color)
    if (before.id !== current.id) {
      layers.close()
      if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
        stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 })
      }
    }
    if (focused()?.id !== previousFocus?.id || !equal(focused()?.target, previousFocus?.target)) extensions.sync()
    const tabs = openTabs(doc)
    const activeIds = new Set(tabs.map(tab => tab.id))
    for (const id of uploads.keys()) if (!activeIds.has(id)) uploads.delete(id)
    for (const id of states.keys()) {
      if (!activeIds.has(id)) { states.delete(id); titles.delete(id) }
    }
    plugins.reconcile(tabs)
    chrome.draw()
    openedZoom?.show()
    canvas?.sync(board().canvas)
    if (canvas && before.id !== current.id) restoreTabStatus(board(), canvas, titles, states)
    // Another window may have changed what the settings show.
    design.refresh()
    options.navigate(focused())
  }
  function change(patch: Partial<ReturnType<typeof board>>) {
    set(updateBoard(doc, doc.selected, item => ({ ...item, ...patch })))
  }
  function open(request: Parameters<typeof openTab>[1], destination?: string) {
    const opened = openTab(doc, request, canvas.area(), destination)
    set(opened.layout)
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
  const shortcut = (id: `oa:${string}`): string | undefined => keys.shortcut(id)
  const picker = boardPicker({ get, set, tone, selector, panels: layers, shortcut, unfinished: plugins.unfinished,
    mark: id => boardMark(doc.boards.filter(item => item.canvas.id === id), states) })
  function select() {
    if (layers.name === 'oa:canvas.list') layers.close()
    else picker.list()
  }
  selector.onclick = select
  function zoom(opener: HTMLElement) {
    openedZoom = zoomMenu(opener, {
      canvas, get: () => board().canvas,
      hint: keys.shortcut,
      closed: () => { openedZoom = undefined },
    })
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
      panels: layers, memory, board, glyph: plugins.glyph, hostId: () => doc.hostId,
      actions: [...keys.actions.filter(action => available(action.id)), ...extensions.current()],
      history: available(ids.sessions) ? plugins.history : undefined,
      extensions: groups(plugins, focused(), layers.close),
      title: t => t.name || titles.get(t.id) || plugins.tiles().find(tile => tile.kind === t.kind)?.label || '新增页签',
      reveal: (card, id) => canvas.reveal(card, id),
      async open(agent, target, separate) {
        const tab = focused()
        if (!separate && !target && tab && plugins.openChild(tab, agent)) return
        try {
          const { workspaceId } = agent
          const address = { agentId: agent.id, ...(workspaceId !== undefined && { workspaceId }) }
          open({ kind: 'oa:chat', target: address }, target?.id)
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error))
        }
      },
    }, tab || anchor ? 0 : memory.group, tab, anchor)
  }
  /** @param page - Where to start. The first page without it. */
  function openSettings(page?: string) {
    choice.canvas = doc.selected
    void plugins.dispatch(points.openSettings, { input: page }).catch(() => toast('设置没打开'))
  }
  const chrome = bars(frame, {
    area: () => canvas.area(), board, change, selector, get, set, panels: layers, available,
    kinds: () => plugins.at(points.tiles, focused()).map(face),
    extensions: () => plugins.at(points.bars, focused()).map(face),
    edit: () => openSettings(designPage),
    mark: () => boardMark(doc.boards.filter(b => b.canvas.id !== doc.selected), states),
    invoke(id, anchor) {
      if (anchor.getAttribute('aria-expanded') === 'true') {
        layers.close()
        document.dispatchEvent(new Event('oa:menu.dismiss'))
        return
      }
      switch (id) {
        case ids.canvas: select(); break
        case ids.zoom: zoom(anchor); break
        case ids.minimap: canvas.command('minimap'); break
        case ids.notifications: notices(layers, anchor); break
        case ids.settings: openSettings(); break
        case ids.sessions: find(undefined, anchor); break
        case ids.search: find(); break
        case ids.newSession: newChat(); break
        default: {
          const entries = [points.bars, points.tiles].flatMap(point => plugins.at(point, focused()))
          const item = entries.find(entry => entry.contribution.id === id)
          if (item) plugins.invoke(item, { tab: focused() })
        }
      }
    },
  })
  const keys = commands({
    invoke(name) {
      openedZoom?.drop()
      canvas.command(name)
    },
    create: () => picker.create(), remove: () => picker.remove(board()), select,
    search: () => find(), history: () => find(), newChat,
    toggle: chrome.toggle, settings: () => openSettings(designPage),
  })
  const extensions = contributedCommands(plugins, keys.registry, focused)
  const host: PluginWindow = {
    chat(id, root, signal, dropped) {
      if (!options.chat) return
      const current = () => openTabs(doc).find(tab => tab.id === id && tab.hostId === doc.hostId)
      if (!current()) return
      const files = uploads.get(id) ?? new Map()
      uploads.set(id, files)
      const services = options.chat
      return chatCommands(services, current, root, signal, files, dropped, {
        available: (point, tab) => plugins.at(point, tab).some(item => item.contribution.kind === 'action'),
        dispatch: (point, tab, input) => plugins.dispatch(point, { tab, input }),
        async directory(agentId) {
          const result = await services.current().backend[methods.get]({ agentId })
          return result?.agent.id === agentId ? result.agent.cwd : undefined
        },
      })
    },
    close(ids) { set(closeTabs(doc, ids)) },
    patch(ids: ReadonlySet<string>, patch: Partial<TabRecord>) { set(patchTabs(doc, ids, patch)) },
    status(ids: ReadonlySet<string>, title: string, status: string) {
      canvas?.status(ids, title, status)
      for (const tab of ids) { titles.set(tab, title); states.set(tab, status) }
      chrome.draw()
      picker.refreshMarks()
    },
    saved: options.save,
    current: focused,
    open,
    notify: message => toast(message),
    dialog(title, mount) {
      const root = el('div', 'oa-plugin-body')
      const close = button('关闭', layers.close, 'general/close')
      const box = el('section', 'oa-panel', el('header', '', title, close), root)
      const component = mount(root)
      layers.open('oa:app.dialog', box, undefined, () => component.dispose())
    },
    layer(name, box) {
      const signal = layers.open(name, box)
      covering = signal
      return { signal, close() { if (!signal.aborted) layers.close() } }
    },
  }
  const design = canvasPlugin({
    get, set, area: () => canvas.area(), bars: chrome.forEditor, kinds: () => plugins.tiles().map(tile => tile.glyph),
  }, choice)
  let mark: MarkWatcher | undefined
  let unmark: (() => void) | undefined
  function followAbout() {
    const next = plugins.at(points.settings).find(entry => entry.contribution.id === aboutPage)?.mark
    if (mark === next) return
    unmark?.()
    mark = next
    chrome.markSettings(undefined)
    unmark = mark?.(value => chrome.markSettings(value?.title))
  }
  const detach = plugins.attach(host, () => {
    followAbout()
    document.dispatchEvent(new Event('oa:menu.dismiss'))
    const isCovered = covering && !covering.aborted
    if (!isCovered) layers.close()
    extensions.sync()
    chrome.draw(true)
    design.refresh()
    canvas?.refreshExtensions()
  }, [design.plugin])
  followAbout()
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
    minimapFollows: () => chrome.has(ids.minimap),
    menu: (card, tab) => plugins.menus(tab ? points.tabMenu : points.cardMenu,
      tab ?? card.tabs.find(item => item.id === card.selected)),
    extraMenu: () => [...plugins.menus(points.canvasMenu, focused()), ...chrome.extra()],
  })
  restoreTabStatus(board(), canvas, titles, states)
  return {
    get canvasName() { return board().canvas.name },
    receive,
    /** What this window looks at now, whether or not the user has moved anything. */
    view: (): LayoutView => view,
    /** @returns How many cards show a tab of a plugin. */
    cards(plugin: string) {
      const isOwn = ({ kind }: TabRecord) => kind === plugin || kind.startsWith(plugin + '.')
      return doc.boards.reduce((sum, item) => sum + item.canvas.cards.filter(card => card.tabs.some(isOwn)).length, 0)
    },
    /**
     * Go to what an address names.
     * @param isLink - Whether the user followed a link, which also opens what is not on a canvas. Coming back to a page
     *   opens nothing: what is gone was closed, here or in another window.
     */
    navigate(tab: Partial<TabRecord>, isLink: boolean) {
      // An address from another host names nothing here.
      const target = tab.hostId === undefined || tab.hostId === doc.hostId ? tab.target : undefined
      if (target) {
        if (focused()?.target?.agentId === target.agentId) return
        const existing = openTabs(doc).find(t => t.target?.agentId === target.agentId)
        if (existing) return reveal(existing.id)
      }
      if (!isLink) return options.navigate(focused())
      if (target) open({ ...tab, kind: 'oa:chat' })
      else if (!tab.target) newChat()
    },
    dispose() {
      unmark?.()
      detach()
      layers.close()
      document.dispatchEvent(new Event('oa:menu.dismiss'))
      document.dispatchEvent(new Event('oa:dialog.dismiss'))
      extensions.clear()
      keys.dispose()
      chrome.dispose()
      canvas.dispose()
      frame.remove()
    },
  }
}
