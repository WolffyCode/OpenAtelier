import { archivedStrip, unavailablePlate, type Unavailable, createFrame, gridBody,
  type CardAction, type TabLabel, type TabRecord } from '@openatelier/frontend-card'
import { element } from '@openatelier/frontend-ui-base'
import type { CanvasOptions, CanvasRecord, ComponentEvents, ComponentView } from './types.ts'
import { zoomTier, type ZoomTier } from './layout/camera.ts'
import { rectsOverlap } from './layout/world.ts'
import type { Geometry } from './model.ts'

interface View {
  body: HTMLElement
  instance?: ComponentView
  kind: string
  shown: boolean
  /** The zoom the tab is drawn at, and the last one it was told. */
  zoom?: number
  givenZoom?: number
  problem?: { reason: Unavailable; recover?: { label:string;run():void } }
  archived?: boolean
  errorKey?: string
}
interface Events {
  closeSelf(id: string): void
  action(id: string, name: CardAction, tab?: string): void
  change(id: string, patch: Partial<TabRecord>): void
  open(id: string, scene: string, initial: Partial<TabRecord>, background?: boolean): void
  invalidate(): void
  /** The user went to the tab now read. */
  enter(): void
}

function identity(tab: TabRecord) {
  const ref = tab.target
  return ref ? JSON.stringify([tab.hostId,ref.workspaceId,ref.agentId]) : tab.id
}

/** One body per live tab. Moving its host must not reconstruct the model or replay a submit. */
export function createViews(world: HTMLElement, options: CanvasOptions, events: Events) {
  const frames = new Map<string, ReturnType<typeof createFrame>>()
  const labels = new Map<string, TabLabel>()
  const views = new Map<string, View>()
  const statuses = new Map<string, { title: string; status: string }>()
  const replied = new Set<string>()
  let reading: string | undefined
  const pictures = new Map<string, HTMLCanvasElement>()
  let tier: ZoomTier = 'normal'
  let dragged: { tab: string } | undefined
  let zoomFrame = 0
  function giveZoom(view: View, reason?: 'resize') {
    if (view.zoom === undefined) return
    view.givenZoom = view.zoom
    view.instance?.onZoom?.(view.zoom,reason)
  }
  /** Several wheel events can arrive within one frame. Only the last zoom of the frame is given. */
  function giveZooms() {
    zoomFrame ||= requestAnimationFrame(() => {
      zoomFrame = 0
      for (const view of views.values()) if (view.shown && view.zoom !== view.givenZoom) giveZoom(view)
    })
  }
  function hide(view: View) {
    if (!view.shown) return
    view.shown = false
    view.instance?.onHide?.()
  }
  function release(id: string, view: View) {
    views.delete(id)
    hide(view)
    view.instance?.dispose()
    view.body.remove()
  }
  function endDrag(drag?: { tab: string }) {
    if (!drag || drag !== dragged) return
    dragged = undefined
    views.get(drag.tab)?.instance?.onDragEnd?.()
    events.invalidate()
  }
  /** @returns Ends this drag only. A drop still settling must not end the drag that follows it. */
  function startDrag(tab: string) {
    endDrag(dragged)
    const drag = { tab }
    dragged = drag
    views.get(tab)?.instance?.onDragStart?.()
    return () => endDrag(drag)
  }
  function status(ids: ReadonlySet<string>, title: string, state: string) {
    for (const id of ids) {
      const old = statuses.get(id)
      if (old?.status === state && old.title === title) continue
      if (state || id === reading) replied.delete(id)
      else if (old?.status === '执行中') replied.add(id)
      statuses.set(id,{ title,status:state })
      events.invalidate()
    }
  }
  function attach(tab: TabRecord): View {
    const stored = views.get(tab.id)
    if (stored?.kind === tab.kind) return stored
    if (stored) release(tab.id, stored)
    const body = element('div','content')
    const view: View = { body, kind: tab.kind, shown: false }
    views.set(tab.id, view)
    if (tab.kind === 'oa:grid') {
      const grid = gridBody((options.tiles ?? []).map(tile => ({
        ...tile, run: (input) => {
          if (tile.activate) tile.activate(tab, input)
          else {
            events.change(tab.id, { kind: tile.kind })
            events.enter()
          }
        },
      })))
      body.append(grid.element)
      view.instance = grid
      return view
    }
    const host = element('div')
    host.dataset.oaContent = tab.id
    host.style.cssText = 'display:flex;flex:1;min-height:0;min-width:0;flex-direction:column'
    body.append(host)
    const live = () => views.get(tab.id) === view
    const actions: ComponentEvents = {
      closeSelf() { if (live()) events.closeSelf(tab.id) },
      status(title, value) {
        if (live()) status(new Set([tab.id]),title,value)
      },
      unavailable(reason, recover) {
        if (!live()) return
        view.problem = reason ? { reason,recover } : undefined
        view.errorKey = undefined
        events.invalidate()
      },
      update(patch) { if (live()) events.change(tab.id, patch) },
      open(scene, patch, background) { if (live()) events.open(tab.id, scene, patch, background) },
    }
    try {
      view.instance = options.mount(host, tab, actions)
      if (dragged?.tab === tab.id) view.instance.onDragStart?.()
    } catch {
      actions.status(tab.name || options.tiles?.find(tile => tile.kind === tab.kind)?.label || '新页签', '打不开')
      view.problem = { reason:{ kind:'failed' }, recover:{ label:'重试',run:() => {
        if (!live()) return
        release(tab.id, view)
        events.invalidate()
      } } }
    }
    return view
  }

  /**
   * Draw the canvas.
   * @param still - how far the stage just moved under the other cards while one grows over them. They stay as they are.
   */
  function render(canvas: CanvasRecord, geo: Geometry, still?: { x: number; y: number }) {
    const tabs = canvas.cards.flatMap(card => card.tabs)
    const alive = new Set(tabs.map(tab => tab.id))
    for (const [id, view] of views) if (!alive.has(id)) release(id, view)
    for (const id of statuses.keys()) if (!alive.has(id)) { statuses.delete(id); replied.delete(id) }
    reading = canvas.cards.find(card => card.id === canvas.focus)?.selected
    if (reading) replied.delete(reading)
    labels.clear()
    const copies = new Map<string,number>()
    for (const tab of tabs) copies.set(identity(tab),(copies.get(identity(tab)) ?? 0) + 1)
    for (const tab of tabs) {
      const current = statuses.get(tab.id)
      const problem = views.get(tab.id)?.problem
      let status = replied.has(tab.id) ? '回了话' : current?.status || ''
      if (problem?.reason.kind === 'offline') status = '不在线'
      else if (problem) status = problem.reason.kind === 'plugin-disabled' ? '插件已停用' : '打不开'
      const tile = options.tiles?.find(item => item.kind === tab.kind)
      labels.set(tab.id, {
        title: tab.name || current?.title || tile?.label || '新页签',
        status,
        copies: copies.get(identity(tab))!,
        glyph: tile?.glyph ?? 'general/layout', color: tile?.color ?? 'graphite',
      })
    }
    tier = zoomTier(geo.camera.zoom,tier)
    const full = canvas.cards.find(card => card.maximized)
    const visible = new Set<string>()
    const retained = new Set<string>()
    const { w,h } = geo.box
    const buffer = { x:-w/2, y:-h/2, w:w*2, h:h*2 }
    // A tab that changes cards goes to the focused one. Its element moves there before its old card lets go of it.
    const focused = canvas.cards.filter(card => card.id === canvas.focus)
    for (const card of [...focused, ...canvas.cards.filter(card => card.id !== canvas.focus)]) {
      let frame = frames.get(card.id)
      const rect = geo.screen(card)
      if (!card.pinned && !card.maximized && !rectsOverlap(buffer,rect)) {
        frame?.dispose()
        frames.delete(card.id)
        continue
      }
      for (const tab of card.tabs) retained.add(tab.id)
      if (full && full !== card) {
        frame?.frame.toggleAttribute('data-covered',!still)
        if (frame) frame.frame.style.translate = still ? still.x + 'px ' + still.y + 'px' : ''
        if (still && views.get(card.selected)?.shown) visible.add(card.selected)
        continue
      }
      if (frame) {
        frame.frame.removeAttribute('data-covered')
        frame.frame.style.translate = ''
      }
      if (!frame) {
        frame = createFrame(card.id,(name,tab) => events.action(card.id,name,tab),pictures)
        frames.set(card.id, frame)
      }
      const active = card.tabs.find(tab => tab.id === card.selected)!
      const { x, y, w, h, zoom } = rect
      if (frame.frame.parentNode !== world) world.append(frame.frame)
      // The hand places the card it drags. A redraw for a new status must not put the card back where it was.
      if (frame.frame.dataset.dragging !== 'card') {
        Object.assign(frame.frame.style, {
          transformOrigin: '0 0', transform: 'translate(' + x + 'px,' + y + 'px) scale(' + zoom + ')',
          width: w / zoom + 'px', height: h / zoom + 'px', zIndex: String(card.pinned ? 1_000_000 + card.z : card.z),
        })
      }
      const shown = card.maximized || card.pinned ? 'normal' : tier
      const resizing = frame.frame.hasAttribute('data-maximized') !== !!card.maximized
      frame.update({ card, focused: card.id === canvas.focus, labels, tier: shown, zoom, color: canvas.color })
      if (shown === 'summary' || shown === 'block') continue
      const inView = rectsOverlap(geo.box, rect)
      if (inView) visible.add(card.selected)
      const view = attach(active)
      const label = labels.get(active.id)!
      const archived = label.status === '已归档'
      if (view.archived !== archived) {
        view.archived = archived
        view.body.querySelector('[data-oa-status-strip=archived]')?.remove()
        if (archived) view.body.append(archivedStrip())
      }
      const key = [card.id,card.tabs.length,view.problem?.reason.kind].join('/')
      if (key !== view.errorKey) {
        view.errorKey = key
        view.body.querySelector('[data-oa-cannot-open]')?.remove()
        const host = view.body.querySelector<HTMLElement>('[data-oa-content]')
        if (host) host.hidden = !!view.problem
        if (view.problem) {
          view.body.append(unavailablePlate(view.problem.reason,label.glyph,label.title,card.tabs.length === 1,
            () => events.action(card.id,'closeTab',active.id),view.problem.recover))
        }
      }
      const moved = view.body.parentNode !== frame.body
      if (moved) {
        frame.body.replaceChildren()
        // Taking a connected element out first would drop its focus, scroll positions and embedded pages.
        if (view.body.isConnected) frame.body.moveBefore(view.body,null)
        else frame.body.append(view.body)
      }
      view.zoom = zoom
      if (inView && (moved || !view.shown)) {
        view.shown = true
        giveZoom(view)
        view.instance?.onShow?.()
      } else if (inView && resizing) giveZoom(view,'resize')
      else if (inView && view.zoom !== view.givenZoom) giveZooms()
    }
    const ids = new Set(canvas.cards.map(card => card.id))
    for (const [id, frame] of frames) if (!ids.has(id)) {
      frame.dispose()
      frames.delete(id)
    }
    for (const [id,view] of views) {
      if (!retained.has(id)) release(id,view)
      else if (!visible.has(id)) hide(view)
    }
  }

  function dispose() {
    dragged = undefined
    cancelAnimationFrame(zoomFrame)
    zoomFrame = 0
    for (const [id,view] of views) release(id,view)
    for (const frame of frames.values()) frame.dispose()
    frames.clear()
    labels.clear()
    pictures.clear()
    statuses.clear()
    replied.clear()
  }
  function clearGrids() {
    for (const [id, view] of views) if (view.kind === 'oa:grid') release(id, view)
  }
  /**
   * @returns Moves the caret into a tab's content; undefined while the tab does not show any. A tab that was hidden may
   * leave drawing its content until the drag that brings it out ends.
   */
  function focusOf(id: string) {
    if (dragged?.tab === id) return
    const view = views.get(id)
    const instance = view?.instance
    if (!view?.shown || view.problem || !instance) return
    return () => { instance.focus?.() }
  }
  return { frames, views, labels, render, startDrag, status, focusOf, clearGrids, dispose }
}

export type Views = ReturnType<typeof createViews>
