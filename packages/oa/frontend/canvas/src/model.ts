import type { CanvasBounds } from './extent.ts'
import { GRID_SIZE, MIN_SIZE, withTabs, withoutTab, type CardRecord, type TabRecord } from '@openatelier/frontend-card'
import { baseFor, cameraInExtent, extentOf } from './extent.ts'
import { fitScaleOf, shownRectOf, storedFieldsOf } from './layout/fit-scale.ts'
import { clampIntoBounds, placeBeside, placeHeadAt, placeInViewCentre, planFitInto } from './layout/placement.ts'
import { viewportOf, type AreaSize, type Point, type WorldRect } from './layout/world.ts'
import type { CanvasRecord, Tile } from './types.ts'

/** World and screen transforms share the usable area inside the bars. */
export function geometry(canvas: CanvasRecord, area: AreaSize) {
  const box = { x: 0, y: 0, w: area.width, h: area.height }
  const extent = extentOf(canvas.extent, box)
  const scale = fitScaleOf(extent.base, extent.bounds)
  const camera = cameraInExtent(canvas.camera, extent, box)
  function world(card: CardRecord): WorldRect {
    return clampIntoBounds(shownRectOf(card, scale, MIN_SIZE), extent.bounds)
  }
  function screen(card: CardRecord) {
    if (card.maximized) return { ...box, zoom: 1 }
    if (card.pinned) return { ...card.pinned, zoom: card.pinned.scale }
    const { x, y, w, h } = world(card)
    const { zoom } = camera
    return { x: (x - camera.x) * zoom, y: (y - camera.y) * zoom, w: w * zoom, h: h * zoom, zoom }
  }
  function store(rect: WorldRect) {
    return { ...rect, ...storedFieldsOf(rect, scale) }
  }
  return { box, extent, camera, world, screen, store, view: viewportOf(camera, area) }
}

export type Geometry = ReturnType<typeof geometry>

/** Compute the new range once on mode changes. Ordinary resizes only project the stored geometry. */
export function inMode(canvas: CanvasRecord, mode: CanvasRecord['mode'], area: AreaSize): CanvasRecord {
  return modeChange(canvas, mode, area).canvas
}

/** What a canvas becomes in another mode, and what a sketch of the change is drawn from. */
export interface ModeChange {
  canvas: CanvasRecord
  /** The window at 100%. */
  window: WorldRect
  /** Where cards can be afterwards. A side without a number is open. */
  bounds: CanvasBounds
  /** The cards that have to move into the range. */
  moves: { card: CardRecord; to: WorldRect }[]
}

export function modeChange(canvas: CanvasRecord, mode: CanvasRecord['mode'], area: AreaSize): ModeChange {
  const { camera, cards } = canvas
  const seen = viewportOf({ ...camera, zoom: 1 }, area)
  if (canvas.mode === mode) return { canvas, window: seen, bounds: {}, moves: [] }
  if (mode === 'free') return { canvas: { ...canvas, mode, extent: undefined }, window: seen, bounds: {}, moves: [] }
  const box = { x: 0, y: 0, w: area.width, h: area.height }
  const normalized = { ...camera, zoom: 1 }
  const free = cards.filter(card => !card.pinned)
  const base = baseFor(mode, normalized, box, free)
  const extent = { mode, base }
  const moves = planFitInto(free.map(card => ({ id: card.id, rect: card })), base)
  let z = nextZ(canvas)
  const range = extentOf(extent, box)
  const next: CanvasRecord = {
    ...canvas, mode, extent, camera: cameraInExtent(normalized, range, box),
    cards: cards.map((card) => {
      const move = moves.find(item => item.id === card.id)
      if (!move) return card
      const { x, y, w, h } = move.rect
      return { ...card, x, y, w, h, z: move.isOnTop ? z++ : card.z }
    }),
  }
  return {
    canvas: next, window: seen, bounds: range.bounds,
    moves: moves.map(({ id, rect }) => ({ card: cards.find(card => card.id === id)!, to: rect })),
  }
}

export function nextZ(canvas: CanvasRecord) {
  return 1 + canvas.cards.reduce((z, card) => Math.max(z, card.z), 0)
}

export function cardAt(canvas: CanvasRecord, id = canvas.focus) {
  return canvas.cards.find(card => card.id === id)
}

export function tabAt(canvas: CanvasRecord, id: string) {
  const card = canvas.cards.find(item => item.tabs.some(tab => tab.id === id))
  const tab = card?.tabs.find(item => item.id === id)
  if (card && tab) return { card, tab }
}

export function patchCard(canvas: CanvasRecord, id: string, fields: Partial<CardRecord>): CanvasRecord {
  return { ...canvas, cards: canvas.cards.map(card => card.id === id ? { ...card, ...fields } : card) }
}

export function patchTab(canvas: CanvasRecord, id: string, fields: Partial<TabRecord>): CanvasRecord {
  const pair = tabAt(canvas, id)
  if (!pair) return canvas
  const tabs = pair.card.tabs.map(tab => tab.id === id ? { ...tab, ...fields, id } : tab)
  return patchCard(canvas, pair.card.id, { tabs })
}

/** Focus and stacking change together. A maximized card relinquishes its place only on explicit navigation. */
export function focus(canvas: CanvasRecord, id?: string, tab?: string) {
  const current = cardAt(canvas, id)
  if (!id || !current) return { ...canvas, focus: undefined }
  const z = nextZ(canvas)
  const selected = current.tabs.find(item => item.id === tab)?.id ?? current.selected
  if (id === canvas.focus && current.z === z - 1 && current.selected === selected) return canvas
  return {
    ...canvas, focus: id,
    cards: canvas.cards.map((card) => {
      if (card.id === id) return { ...card, z, selected }
      return card.maximized ? { ...card, maximized: false } : card
    }),
  }
}

export function addCard(canvas: CanvasRecord, geo: Geometry, tab: TabRecord, source?: CardRecord,
  point?: Point, background = false, group?: string) {
  const size = tab.kind === 'oa:grid' ? GRID_SIZE : { w: 440, h: 360 }
  const fields = geo.extent.bounds
  let rect = placeInViewCentre(size, geo.view, fields)
  if (point) rect = placeHeadAt(size, point, fields)
  else if (source) rect = placeBeside(size, geo.world(source), canvas.cards.filter(c => !c.pinned).map(geo.world), fields)
  const card: CardRecord = {
    id: crypto.randomUUID(), ...geo.store(rect), z: nextZ(canvas), selected: tab.id, tabs: [tab],
    linkGroups: group ? [group] : undefined,
  }
  const next = { ...canvas, cards: [...canvas.cards, card] }
  return background ? next : focus(next, card.id)
}

/** Opening a grid tile replaces that grid. A neighbour places the tab immediately after it. */
export function placeTab(canvas: CanvasRecord, area: AreaSize, tab: TabRecord, beside?: string, destination?: string) {
  const neighbour = beside && tabAt(canvas, beside)
  if (neighbour) {
    const { card } = neighbour
    const before = card.tabs[card.tabs.indexOf(neighbour.tab) + 1]?.id
    return focus(patchCard(canvas, card.id, { ...withTabs(card, [tab], tab.id, before), collapsed: false }), card.id)
  }
  const grid = destination && tabAt(canvas, destination)
  if (grid && grid.tab.kind === 'oa:grid') {
    const tabs = grid.card.tabs.map(item => item === grid.tab ? { ...item, ...tab } : item)
    return focus(patchCard(canvas, grid.card.id, { tabs }), grid.card.id, tab.id)
  }
  const active = cardAt(canvas)
  if (active?.maximized) return patchCard(canvas, active.id, withTabs(active, [tab], tab.id))
  return addCard(canvas, geometry(canvas, area), tab, active)
}

/** Closing does not stop the underlying process. Undo restores exactly the same tab identities. */
export function closeCard(canvas: CanvasRecord, card: CardRecord): CanvasRecord {
  const cards = canvas.cards.filter(item => item.id !== card.id)
  const next = canvas.focus === card.id ? cards.toSorted((a,b) => b.z - a.z)[0]?.id : canvas.focus
  const archived = { ...card }
  delete archived.maximized
  return { ...canvas, focus: next, cards, closed: [...canvas.closed, archived] }
}

export function reopen(canvas: CanvasRecord, id = canvas.closed.at(-1)?.id) {
  const card = canvas.closed.find(item => item.id === id)
  if (!card) return canvas
  const closed = canvas.closed.filter(item => item !== card)
  return focus({ ...canvas, closed, cards: [...canvas.cards, card] }, card.id)
}

export function matchingTab(tabs: TabRecord[], incoming: TabRecord, tiles?: Tile[]) {
  const declaration = tiles?.find(tile => tile.kind === incoming.kind)
  if (!declaration?.same) return
  for (const existing of tabs) {
    if (existing.kind !== incoming.kind || existing.hostId !== incoming.hostId) continue
    try {
      if (declaration.same(existing,incoming)) return existing
    } catch {
      // Uncertain identity must never cause the incoming view to be discarded.
      return
    }
  }
}

/** A drop resolves against live records, never stale drag snapshots which might omit a newly arrived target. */
export function transfer(canvas: CanvasRecord, from: string, to: string, tabId?: string, before?: string, tiles?: Tile[]): CanvasRecord {
  const source = cardAt(canvas, from)
  const target = cardAt(canvas, to)
  if (!source || !target || (!tabId && (from === to || source.pinned))) return canvas
  const moving = source.tabs.filter(tab => !tabId || tab.id === tabId)
  if (!moving.length || moving.some(tab => tab.id === before)) return canvas
  const additions: TabRecord[] = []
  let selected = tabId ?? source.selected
  for (const tab of moving) {
    const same = from === to ? undefined : matchingTab([...target.tabs, ...additions],tab,tiles)
    if (!same) additions.push(tab)
    else if (tab.id === selected) selected = same.id
  }
  const updated = withTabs(target, additions, selected, before)
  const left = tabId ? withoutTab(source, tabId) : undefined
  const cards = canvas.cards.flatMap((card) => {
    if (card.id === to) return [updated]
    if (card.id !== from) return [card]
    return left ? [left] : []
  })
  return focus({ ...canvas, cards }, to, updated.selected)
}

/**
 * A detached tab keeps its source's dimensions, drafts and native target.
 * @param at - The new card's id and corner. Without it the card goes beside its source.
 */
export function detach(canvas: CanvasRecord, geo: Geometry, id: string, at?: Point & { card: string }) {
  const pair = tabAt(canvas, id)
  if (!pair) return canvas
  const { card, tab } = pair
  const left = withoutTab(card, id)
  if (!left) return canvas
  const size = geo.world(card)
  const rect = at ? clampIntoBounds({ x: at.x, y: at.y, w: size.w, h: size.h }, geo.extent.bounds)
    : placeBeside({ w: size.w, h: size.h }, size, canvas.cards.map(geo.world), geo.extent.bounds)
  const created: CardRecord = { id: at?.card ?? crypto.randomUUID(), ...geo.store(rect), z: nextZ(canvas), tabs: [tab], selected: id }
  const next = patchCard(canvas, card.id, left)
  return focus({ ...next, cards: [...next.cards, created] }, created.id)
}

/** Pinning freezes the current screen size. Unpinning restores the card at the same screen position. */
export function pin(canvas: CanvasRecord, geo: Geometry, card: CardRecord) {
  const { x, y, w, h, zoom } = geo.screen(card)
  if (!card.pinned) return patchCard(canvas, card.id, { pinned: { x, y, w, h, scale: zoom } })
  const camera = geo.camera
  const rect = { x: camera.x + x / camera.zoom, y: camera.y + y / camera.zoom, w: w / zoom, h: h / zoom }
  return patchCard(canvas, card.id, { pinned: undefined, ...geo.store(clampIntoBounds(rect, geo.extent.bounds)) })
}
