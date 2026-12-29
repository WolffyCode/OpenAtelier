import { createFrame, gridBody, type CardAction, type TabLabel, type TabRecord } from '@openatelier/frontend-card'
import { element } from '@openatelier/frontend-ui-base'
import type { CanvasOptions, CanvasRecord, ComponentEvents, ComponentView } from './types.ts'
import { zoomTier, type ZoomTier } from './layout/camera.ts'
import { rectsOverlap } from './layout/world.ts'
import type { Geometry } from './model.ts'

type View = { body: HTMLElement; instance?: ComponentView; kind: string; shown: boolean }
interface Events {
  action(id: string, name: CardAction, tab?: string): void
  change(id: string, patch: Partial<TabRecord>): void
  open(id: string, scene: string, initial: Partial<TabRecord>, background?: boolean): void
  invalidate(): void
}

function identity(tab: TabRecord) {
  const ref = tab.target
  return ref ? JSON.stringify([ref.instanceId,ref.workspaceId,ref.agentId]) : tab.id
}

/** One body per live tab. Moving its host must not reconstruct the model or replay a submit. */
export function createViews(world: HTMLElement, options: CanvasOptions, events: Events) {
  const frames = new Map<string, ReturnType<typeof createFrame>>()
  const labels = new Map<string, TabLabel>()
  const views = new Map<string, View>()
  const statuses = new Map<string, { title: string; status: string }>()
  const pictures = new Map<string, HTMLCanvasElement>()
  let tier: ZoomTier = 'normal'
  function release(id: string, view: View) {
    views.delete(id)
    statuses.delete(id)
    view.instance?.dispose()
    view.body.remove()
  }
  function status(ids: ReadonlySet<string>, title: string, state: string) {
    for (const id of ids) {
      const old = statuses.get(id)
      if (old?.status === state && old.title === title) continue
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
      body.append(gridBody((options.tiles ?? []).map(tile => ({
        ...tile, run: () => events.change(tab.id, { kind: tile.kind }),
      }))))
      return view
    }
    const host = element('div')
    host.dataset.oaContent = tab.id
    host.style.cssText = 'display:flex;flex:1;min-height:0;min-width:0;flex-direction:column'
    body.append(host)
    const live = () => views.get(tab.id) === view
    const actions: ComponentEvents = {
      status(title, status) {
        if (!live()) return
        const prior = statuses.get(tab.id)
        if (prior?.title === title && prior.status === status) return
        statuses.set(tab.id, { title, status })
        events.invalidate()
      },
      update(patch) { if (live()) events.change(tab.id, patch) },
      open(scene, patch, background) { if (live()) events.open(tab.id, scene, patch, background) },
    }
    try {
      view.instance = options.mount(host, tab, actions)
    } catch {
      actions.status(tab.name || '对话', '打不开')
      const retry = element('button', 'button', '重试')
      retry.onclick = () => {
        if (!live()) return
        release(tab.id, view)
        events.invalidate()
      }
      body.replaceChildren(element('div','cannotOpen',element('div','cannotOpenPlate','无法打开对话',retry)))
    }
    return view
  }

  function render(canvas: CanvasRecord, geo: Geometry) {
    const tabs = canvas.cards.flatMap(card => card.tabs)
    const alive = new Set(tabs.map(tab => tab.id))
    for (const [id, view] of views) if (!alive.has(id)) release(id, view)
    const ids = new Set(canvas.cards.map(card => card.id))
    for (const [id, frame] of frames) if (!ids.has(id)) {
      frame.dispose()
      frames.delete(id)
    }
    labels.clear()
    const copies = new Map<string,number>()
    for (const tab of tabs) copies.set(identity(tab),(copies.get(identity(tab)) ?? 0) + 1)
    for (const tab of tabs) {
      const current = statuses.get(tab.id)
      const tile = options.tiles?.find(item => item.kind === tab.kind)
      labels.set(tab.id, {
        title: tab.name || current?.title || tile?.label || '新增页签',
        status: current?.status || '', copies: copies.get(identity(tab))!,
        glyph: tile?.glyph ?? 'general/layout', color: tile?.color ?? 'graphite',
      })
    }
    tier = zoomTier(geo.camera.zoom,tier)
    const full = canvas.cards.find(card => card.maximized)
    const visible = new Set<string>()
    for (const card of canvas.cards) {
      let frame = frames.get(card.id)
      const rect = geo.screen(card)
      if ((full && full !== card) || !rectsOverlap(geo.box, rect)) {
        frame?.frame.remove()
        continue
      }
      if (!frame) {
        frame = createFrame(card.id,(name,tab) => events.action(card.id,name,tab),pictures)
        frames.set(card.id, frame)
      }
      const active = card.tabs.find(tab => tab.id === card.selected)!
      const { x, y, w, h, zoom } = rect
      if (frame.frame.parentNode !== world) world.append(frame.frame)
      Object.assign(frame.frame.style, {
        transformOrigin: '0 0', transform: 'translate(' + x + 'px,' + y + 'px) scale(' + zoom + ')',
        width: w / zoom + 'px', height: h / zoom + 'px', zIndex: String(card.pinned ? 1_000_000 + card.z : card.z),
      })
      const shown = card.maximized || card.pinned ? 'normal' : tier
      frame.update({ card, focused: card.id === canvas.focus, labels, tier: shown, zoom, color: canvas.color })
      if (shown === 'summary' || shown === 'block') continue
      visible.add(card.selected)
      const view = attach(active)
      const moved = view.body.parentNode !== frame.body
      if (moved) frame.body.replaceChildren(view.body)
      if (moved || !view.shown) view.instance?.onShow?.()
      view.shown = true
    }
    for (const [id,view] of views) if (!visible.has(id)) view.shown = false
  }

  function dispose() {
    for (const [id,view] of views) release(id,view)
    for (const frame of frames.values()) frame.dispose()
    frames.clear()
    labels.clear()
    pictures.clear()
  }
  return { frames, views, labels, render, status, dispose }
}

export type Views = ReturnType<typeof createViews>
