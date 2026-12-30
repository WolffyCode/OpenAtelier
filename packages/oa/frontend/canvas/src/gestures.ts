import {
  flyCardBack, growChipInto, insertionBefore, isMotionReduced, landChip, landingBox, openTabCard, returnTabCard,
  screenBoxOf, shrinkIntoChip, DRAG_MS, MERGE_CHIP, MIN_SIZE, type CardRecord, type ScreenBox,
} from '@openatelier/frontend-card'
import { element, toast } from '@openatelier/frontend-ui-base'
import type { Stage } from './actions.ts'
import { focusedElement, usedField } from './caret.ts'
import { cameraInExtent } from './extent.ts'
import { boundsHitsOf, clampIntoBounds, clampResizeIntoBounds } from './layout/placement.ts'
import { snapMove, snapResize, type SnapGuide } from './layout/snap.ts'
import { rectsOverlap, worldPointAt, type Camera, type Point, type WorldRect } from './layout/world.ts'
import { cardAt, detach, focus, matchingTab, patchCard, transfer, type Geometry } from './model.ts'
import { drawGuides, type overlays } from './overlays.ts'
import type { CanvasRecord } from './types.ts'

/** What a gesture shows before it is saved. */
interface Previews {
  preview(camera: Camera): void
  propose(change: (canvas: CanvasRecord) => CanvasRecord): void
  settle(next?: CanvasRecord): void
}

/** The opposite edge is stationary, including when the minimum dimension is reached. */
export function resizedRect(start: WorldRect, edge: string, delta: Point, min = MIN_SIZE) {
  const west = edge.includes('w')
  const north = edge.includes('n')
  const w = Math.max(min.w, start.w + (edge.includes('e') ? delta.x : 0) - (west ? delta.x : 0))
  const h = Math.max(min.h, start.h + (edge.includes('s') ? delta.y : 0) - (north ? delta.y : 0))
  return { x: west ? start.x + start.w - w : start.x, y: north ? start.y + start.h - h : start.y, w, h }
}

/** @returns Whether an element is in another, or in the root of a component that is. */
function isInside(element: Element, container: Element | undefined): boolean {
  if (!container) return false
  if (container.contains(element)) return true
  const root = element.getRootNode()
  return root instanceof ShadowRoot && isInside(root.host,container)
}

function side(edge: string, near: string, far: string): 'near' | 'far' | undefined {
  if (edge.includes(near)) return 'near'
  if (edge.includes(far)) return 'far'
}

/** Pointer movement previews geometry only. Releasing commits once using the live tab data. */
export function gestures(owner: Stage, overlay: ReturnType<typeof overlays>, { preview, propose, settle }: Previews,
  land: () => boolean, pick: (card?: string) => boolean, signal: AbortSignal) {
  const { element:stage, current, views, commit } = owner
  const guides = element('div','guides')
  const chip = element('div','mergeChip')
  chip.style.cssText = 'width:'+MERGE_CHIP.width+'px;height:'+MERGE_CHIP.height+'px'
  const badge = element('div','sizeBadge')
  const marker = element('div','tabInsert')
  // Carries the cursor of a pan. Setting it on the cards instead restyles every element in them on the first move.
  const shield = element('div','panShield')
  let blockClick = false
  let hints = 0
  let wheelHints = 0
  type Drag = {
    id: number
    start: Point
    /** The last move of the pointer. */
    last?: PointerEvent
    card?: CardRecord
    tab?: string
    edge?: string
    moved: boolean
    pan: boolean
    geo: Geometry
    /** The other card's header under the pointer, and whether the pointer stayed there long enough to merge. */
    over?: string
    held?: boolean
    timer?: number
    target?: string
    before?: string
    /** Where the tab was in its strip before it became the card being dragged. */
    home?: ScreenBox
    opening?: Animation
    rect?: WorldRect
    camera?: Camera
    finish?: () => void
    /** What had the focus in this card before the press took it. */
    focused?: Element
  }
  let drag: Drag | undefined
  const frame = (id?: string) => id ? views.frames.get(id)?.frame : undefined

  function point(event: PointerEvent) {
    const box = stage.getBoundingClientRect()
    return { x:event.clientX - box.left, y:event.clientY - box.top }
  }
  function clearTarget() {
    const target = frame(drag?.target)
    target?.removeAttribute('data-merge-target')
    target?.querySelectorAll('[data-oa-tab-merging]').forEach(node => node.removeAttribute('data-oa-tab-merging'))
    marker.remove()
  }
  function cancel() {
    const active = drag
    if (!active) return false
    const source = frame(active.card?.id)
    const flying = chip.isConnected ? chip : source
    if (active.home && flying) returnTabCard(flying,active.home)
    const old = source && screenBoxOf(source)
    clear(active)
    if (active.moved) {
      settle()
      if (source && old && active.card && !active.tab && !active.edge && !active.home && !isMotionReduced(window)) {
        const box = stage.getBoundingClientRect()
        flyCardBack(source,{ left:old.left-box.left, top:old.top-box.top })
      }
    }
    giveFocusBack(active)
    active.finish?.()
    return true
  }
  /** Take the gesture's marks off the page. What it previewed stays until it is settled. */
  function clear(active: Drag) {
    clearTarget()
    clearTimeout(active.timer)
    drag = undefined
    const source = frame(active.card?.id)
    shield.remove()
    stage.removeAttribute('data-arranging')
    source?.removeAttribute('data-dragging')
    source?.removeAttribute('data-merge-source')
    source?.querySelector('[data-dragged]')?.removeAttribute('data-dragged')
    chip.remove()
    badge.remove()
    guides.remove()
    if (stage.hasPointerCapture(active.id)) stage.releasePointerCapture(active.id)
    if (active.moved) blockClick = true
  }
  /** Moving a card is not leaving it: typing goes on where it was. */
  function giveFocusBack({ focused,moved }: Drag) {
    if (moved && focused instanceof HTMLElement) focused.focus({ preventScroll:true })
  }
  function begin(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element) || drag) return
    blockClick = false
    const target = event.target
    const focused = focusedElement()
    if (target.closest('.link-panel,.edge-dot,.link-lineBar,.link-lineHit')) return
    const id = target.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    const card = id ? cardAt(current(),id) : undefined
    if (pick(id)) { event.preventDefault(); event.stopPropagation(); blockClick = true; return }
    const pan = event.shiftKey && (event.metaKey || event.ctrlKey)
    if (!pan && card) {
      commit(focus(current(),card.id))
      if (target.closest('button,input,textarea,[contenteditable]')) return
      if (!target.closest('.head,.resize,.viewCover,.summary-face,.summary-block')) return
    }
    const inCard = focused && isInside(focused,frame(card?.id))
    // Keep the field focused through the press itself, without breaking an unfinished composition.
    const blankHead = inCard && target.closest('.head') && !target.closest('[data-tab]')
    // A name being edited in the header is stored when its field is left.
    const isNaming = !!focused?.closest('.head')
    const keepField = (pan || blankHead) && !isNaming && usedField(focused)
    if (keepField) event.preventDefault()
    if (current().cards.some(item => item.maximized)) return
    drag = { id:event.pointerId,start:point(event),pan,moved:false,geo:owner.geo() }
    if (pan) return
    drag.card = card
    drag.tab = target.closest<HTMLElement>('[role=tab]')?.dataset.tab
    drag.edge = target.closest<HTMLElement>('[data-edge]')?.dataset.edge
    if (inCard && !keepField) drag.focused = focused
  }

  /** @returns The card whose header is on top under the pointer, below the card being dragged. */
  function headerUnder(active: Drag, event: PointerEvent): string | undefined {
    for (const node of document.elementsFromPoint(event.clientX,event.clientY)) {
      const id = node.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
      if (!id || (!active.tab && id === active.card?.id)) continue
      return node.closest('[data-oa-card-head]') ? id : undefined
    }
  }

  function destination(active: Drag, event: PointerEvent) {
    clearTarget()
    active.target = undefined
    active.before = undefined
    const source = active.card
    if (!source || (source.pinned && !active.tab) || active.edge) return
    const to = headerUnder(active,event)
    const head = views.frames.get(to ?? '')?.head
    if (!active.tab && active.over !== to) {
      active.over = to
      active.held = false
      clearTimeout(active.timer)
      if (to) active.timer = window.setTimeout(() => { active.held = true; move(event) },DRAG_MS.dwell)
    }
    // Within its own header a tab changes places at once. Over another it is torn off first, and that card waits like any other.
    const isReady = active.tab ? to === source.id : active.held
    if (!to || !head || !isReady) return
    active.target = to
    if (to !== source.id) frame(to)?.setAttribute('data-merge-target','')
    const nodes = [...head.querySelectorAll<HTMLElement>('[data-tab]')].filter(node => node.dataset.tab !== active.tab)
    const target = cardAt(current(),to)
    if (source.id !== to && target) {
      const matches = source.tabs.map(tab => matchingTab(target.tabs,tab,owner.options.tiles)).filter(Boolean)
      for (const match of matches) {
        nodes.find(node => node.dataset.tab === match?.id)?.setAttribute('data-oa-tab-merging','')
      }
      if (matches.length === source.tabs.length) return
    }
    const boxes = nodes.map(node => ({ id:node.dataset.tab!, ...screenBoxOf(node) }))
    active.before = insertionBefore(boxes,event.clientX) ?? undefined
    const ref = nodes.find(node => node.dataset.tab === active.before)
    const left = ref?.getBoundingClientRect().left ?? nodes.at(-1)?.getBoundingClientRect().right
    if (left !== undefined) {
      const box = head.getBoundingClientRect()
      marker.style.left = ((left-box.left) * head.offsetWidth / box.width) + 'px'
      head.append(marker)
    }
  }

  function showChip(active: Drag, source: HTMLElement, at: Point) {
    if (!chip.isConnected) {
      const label = views.labels.get(active.tab ?? active.card!.selected)
      chip.textContent = label?.title ?? ''
      const others = active.card!.tabs.length - 1
      if (!active.tab && others > 0) chip.append(element('span','mergeChipCount','+'+others))
      stage.append(chip)
    }
    // The animations of the chip move it by transform. The two would override each other in one property.
    chip.style.translate = (at.x-MERGE_CHIP.grabX)+'px '+(at.y-MERGE_CHIP.height/2)+'px'
    if (!active.tab && !source.hasAttribute('data-merge-source')) {
      shrinkIntoChip(chip,screenBoxOf(source))
      source.dataset.mergeSource = ''
    }
  }

  /**
   * A tab out of its header becomes a card under the pointer, which keeps holding the same point of the tab. From then
   * on the gesture moves that card. Nothing is saved before the release.
   * @returns The new card's element; undefined for a tab that is already alone.
   */
  function tearOff(active: Drag, at: Point): HTMLElement | undefined {
    const { geo:g, card, tab } = active
    const source = frame(card?.id)
    const node = [...source?.querySelectorAll<HTMLElement>('[data-tab]') ?? []].find(n => n.dataset.tab === tab)
    const strip = node?.parentElement
    if (!source || !tab || !node || !strip) return
    const home = screenBoxOf(node)
    const box = screenBoxOf(source)
    const stageBox = screenBoxOf(stage)
    const scale = box.width / source.offsetWidth
    const zoom = g.camera.zoom
    const grab = {
      x:(active.start.x+stageBox.left-home.left + screenBoxOf(strip).left-box.left)/scale,
      y:(active.start.y+stageBox.top-box.top)/scale,
    }
    const corner = { x:g.camera.x+at.x/zoom-grab.x, y:g.camera.y+at.y/zoom-grab.y }
    const width = node.offsetWidth
    const id = crypto.randomUUID()
    source.removeAttribute('data-dragging')
    clearTarget()
    chip.remove()
    propose(canvas => detach(canvas,g,tab,{ card:id,...corner }))
    const made = cardAt(current(),id)
    const drawn = views.frames.get(id)
    if (!made || !drawn) return
    const placed = g.world(made)
    active.card = made
    active.tab = undefined
    active.home = home
    // A corner beyond the canvas was moved inside it. The pointer still counts from the corner it asked for.
    active.start = { x:at.x-(corner.x-placed.x)*zoom, y:at.y-(corner.y-placed.y)*zoom }
    drawn.frame.dataset.dragging = 'card'
    active.opening = openTabCard(drawn.frame,drawn.body,{ width,height:MERGE_CHIP.height })
    return drawn.frame
  }

  function move(event: PointerEvent) {
    const active = drag
    if (!active || active.id !== event.pointerId) return
    const at = point(event)
    if (!active.moved && Math.hypot(at.x-active.start.x,at.y-active.start.y) < 4) return
    active.last = event
    if (!active.moved) {
      if (land()) active.start = at
      // A flight may also have arrived since the press.
      active.geo = owner.geo()
      stage.setPointerCapture(event.pointerId)
      if (!active.card && !active.pan && hints++ < 3) toast('按住 ⇧⌘ 拖动来平移画布')
      if (active.pan && current().mode === 'fixed') toast('固定一屏不能平移')
      if (active.card && !active.edge) active.finish = views.startDrag(active.tab ?? active.card.selected)
    }
    active.moved = true
    event.preventDefault()
    const g = active.geo
    if (active.pan) {
      const { x,y,zoom } = g.camera
      if (!shield.isConnected) stage.append(shield)
      const by = { x:(at.x-active.start.x)/zoom, y:(at.y-active.start.y)/zoom }
      active.camera = cameraInExtent({ x:x-by.x, y:y-by.y, zoom },g.extent,g.box)
      preview(active.camera)
      overlay.follow(current(),owner.geo())
      return
    }
    let source = frame(active.card?.id)
    if (!source) return
    stage.dataset.arranging = ''
    source.dataset.dragging = active.tab ? 'tab' : 'card'
    destination(active,event)
    if (active.tab && !active.target) {
      source = tearOff(active,at)
      destination(active,event)
    }
    const card = active.card
    if (!card || !source) return
    if (active.tab) {
      const node = [...source.querySelectorAll<HTMLElement>('[data-tab]')].find(n => n.dataset.tab === active.tab)
      if (node) node.dataset.dragged = ''
    }
    if (active.target || active.tab) {
      showChip(active,source,at)
      guides.remove()
      return
    }
    const start = card.pinned ?? g.world(card)
    const zoom = card.pinned ? 1 : g.camera.zoom
    const delta = { x:(at.x-active.start.x)/zoom, y:(at.y-active.start.y)/zoom }
    const scale = card.pinned?.scale ?? 1
    const min = { w:MIN_SIZE.w*scale,h:MIN_SIZE.h*scale }
    const { x,y,w,h } = start
    const edge = active.edge
    let rect = edge ? resizedRect(start,edge,delta,min) : { x:x+delta.x,y:y+delta.y,w,h }
    const nearby = current().cards.filter(c => c.id !== card.id && !c.pinned).map(g.world).filter(r => rectsOverlap(g.view,r))
    let lines: SnapGuide[] = []
    if (!event.metaKey && !event.ctrlKey && !card.pinned) {
      const sides = { across:side(edge ?? '','w','e'), down:side(edge ?? '','n','s') }
      const hit = edge ? snapResize(rect,sides,min,nearby,zoom) : snapMove(rect,nearby,zoom)
      rect = hit.rect
      lines = hit.guides
    }
    stage.append(guides)
    drawGuides(guides,lines,g)
    const bounds = card.pinned ? { left:0,top:0,right:g.box.w,bottom:g.box.h } : g.extent.bounds
    const kept = edge ? clampResizeIntoBounds(rect,bounds) : clampIntoBounds(rect,bounds)
    for (const hit of boundsHitsOf(rect,kept,bounds)) {
      const node = element('span','boundsEdge')
      node.dataset.oaBoundsEdge = hit.side
      const vertical = hit.side === 'left' || hit.side === 'right'
      node.style[vertical ? 'left' : 'top'] = (hit.at - (vertical ? g.camera.x : g.camera.y)) * zoom + 'px'
      node.style[vertical ? 'top' : 'left'] = (hit.from - (vertical ? g.camera.y : g.camera.x)) * zoom + 'px'
      node.style[vertical ? 'height' : 'width'] = (hit.to-hit.from)*zoom+'px'
      guides.append(node)
    }
    const result = { ...kept,w:Math.max(min.w,kept.w),h:Math.max(min.h,kept.h) }
    active.rect = result
    const left = (result.x - (card.pinned ? 0 : g.camera.x)) * zoom
    const top = (result.y - (card.pinned ? 0 : g.camera.y)) * zoom
    Object.assign(source.style, { transform:'translate('+left+'px,'+top+'px) scale('+(zoom*scale)+')',
      width:result.w/scale+'px', height:result.h/scale+'px' })
    if (chip.isConnected) {
      growChipInto(chip,screenBoxOf(source),DRAG_MS.shrink)
      chip.remove()
      source.removeAttribute('data-merge-source')
    }
    if (edge) {
      badge.textContent = Math.round(result.w/scale)+' × '+Math.round(result.h/scale)
      source.append(badge)
    } else if (!card.pinned) overlay.follow(current(),g,{ id:card.id, rect:result })
  }

  function end(event: PointerEvent) {
    const active = drag
    if (!active || active.id !== event.pointerId) return
    const { card,target,opening,finish } = active
    if (active.moved && target && chip.isConnected) {
      const head = views.frames.get(target)?.head
      if (head) landChip(chip,landingBox(marker.isConnected ? marker : head,true))
    }
    clear(active)
    if (active.moved) settle(outcome(active))
    else if (!active.pan && !card) commit(focus(current()))
    if (active.moved && (active.tab || active.home)) owner.enter()
    else giveFocusBack(active)
    if (!finish) return
    // A tab let go while its card still opens has its final size only when the card has.
    if (!target && opening?.playState === 'running') {
      opening.addEventListener('finish',finish)
      opening.addEventListener('cancel',finish)
    } else finish()
  }

  /** @returns The canvas a released drag leads to; undefined if it changes nothing. */
  function outcome({ card,tab,target,before,rect,camera,geo }: Drag): CanvasRecord | undefined {
    const canvas = current()
    if (camera) return { ...canvas,camera }
    const live = card && cardAt(canvas,card.id)
    if (!live) return
    if (target) return transfer(canvas,live.id,target,tab,before,owner.options.tiles)
    if (rect) return patchCard(canvas,live.id,live.pinned ? { pinned:{ ...live.pinned,...rect } } : geo.store(rect))
  }

  stage.addEventListener('pointerdown',begin,{ capture:true,signal })
  window.addEventListener('pointermove',move,{ signal })
  window.addEventListener('pointerup',end,{ signal })
  window.addEventListener('pointercancel',cancel,{ signal })
  window.addEventListener('blur',cancel,{ signal })
  window.addEventListener('keyup',(event) => {
    const isChordHeld = event.shiftKey && (event.metaKey || event.ctrlKey)
    if (drag?.pan && !isChordHeld) endPan()
  },{ signal })
  /** Let go of a card that was closed in another window. */
  function release() {
    const held = drag?.card?.id
    if (held && !cardAt(current(),held)) cancel()
  }
  /** Something else moved or zoomed the camera during a drag. The hand keeps what it holds and goes on from there. */
  function regrip() {
    const active = drag
    if (!active?.moved || !active.last) return
    const before = active.geo.camera
    active.geo = owner.geo()
    if (active.pan) {
      active.start = point(active.last)
      active.camera = undefined
      return
    }
    // A pinned card does not move with the camera.
    if (!active.card || active.card.pinned) return
    const { x,y,zoom } = active.geo.camera
    const pressed = worldPointAt(before,active.start)
    active.start = { x:(pressed.x-x)*zoom, y:(pressed.y-y)*zoom }
    move(active.last)
  }
  function endPan() {
    const camera = drag?.camera
    cancel()
    if (camera) commit({ ...current(),camera })
  }
  window.addEventListener('keydown',(event) => {
    if (event.key === 'Escape' && cancel()) { event.stopPropagation(); event.preventDefault() }
  },{ capture:true,signal })
  stage.addEventListener('click',(event) => {
    if (blockClick) { event.stopPropagation(); event.preventDefault(); blockClick = false }
  },{ capture:true,signal })
  stage.addEventListener('wheel',(event) => {
    if (event.target === stage && !event.metaKey && !event.ctrlKey && wheelHints++ < 3) toast('按住 ⇧⌘ 滚动来缩放画布')
  },{ signal })
  stage.addEventListener('dblclick',(event) => {
    if (!(event.target instanceof Element) || event.target.closest('button,input,[role=tab]')) return
    const id = event.target.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    if (!id) return
    if (event.target.closest('.summary-face,.summary-block,.viewCover')) owner.reveal(id,undefined,true)
    else if (event.target.closest('.head')) {
      const card = cardAt(current(),id)
      if (card) commit(patchCard(current(),id,{ maximized:!card.maximized }))
    }
  },{ signal })
  return { cancel, release, regrip, isPanning: () => !!drag?.pan }
}
