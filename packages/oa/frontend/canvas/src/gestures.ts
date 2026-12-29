import {
  flyCardBack, insertionBefore, isMotionReduced, landChip, landingBox, openTabCard, screenBoxOf, shrinkIntoChip,
  MIN_SIZE, type CardRecord,
} from '@openatelier/frontend-card'
import { element, toast } from '@openatelier/frontend-ui-base'
import type { Stage } from './actions.ts'
import { cameraInExtent } from './extent.ts'
import { boundsHitsOf, clampIntoBounds, clampResizeIntoBounds } from './layout/placement.ts'
import { snapMove, snapResize, type SnapGuide } from './layout/snap.ts'
import { rectsOverlap, worldPointAt, type Camera, type Point, type WorldRect } from './layout/world.ts'
import { cardAt, detach, focus, matchingTab, patchCard, transfer, type Geometry } from './model.ts'
import { drawGuides, type overlays } from './overlays.ts'

/** The opposite edge is stationary, including when the minimum dimension is reached. */
export function resizedRect(start: WorldRect, edge: string, delta: Point, min = MIN_SIZE) {
  const west = edge.includes('w')
  const north = edge.includes('n')
  const w = Math.max(min.w, start.w + (edge.includes('e') ? delta.x : 0) - (west ? delta.x : 0))
  const h = Math.max(min.h, start.h + (edge.includes('s') ? delta.y : 0) - (north ? delta.y : 0))
  return { x: west ? start.x + start.w - w : start.x, y: north ? start.y + start.h - h : start.y, w, h }
}

function side(edge: string, near: string, far: string): 'near' | 'far' | undefined {
  if (edge.includes(near)) return 'near'
  if (edge.includes(far)) return 'far'
}

/** Pointer movement previews geometry only. Releasing commits once using the live tab data. */
export function gestures(owner: Stage, overlay: ReturnType<typeof overlays>, preview: (camera?: Camera) => void,
  interrupt: () => void, pick: (card?: string) => boolean, signal: AbortSignal) {
  const { element:stage, current, views, commit } = owner
  const guides = element('div','guides')
  const chip = element('div','mergeChip')
  chip.style.cssText = 'width:196px;height:36px'
  const badge = element('div','sizeBadge')
  const marker = element('div','tabInsert')
  const ghost = element('div','ghost')
  // Carries the cursor of a pan. Setting it on the cards instead restyles every element in them on the first move.
  const shield = element('div','panShield')
  let blockClick = false
  let hints = 0
  let wheelHints = 0
  type Drag = {
    id: number
    start: Point
    card?: CardRecord
    tab?: string
    edge?: string
    moved: boolean
    pan: boolean
    geo: Geometry
    target?: string
    before?: string
    rect?: WorldRect
    camera?: Camera
    finish?: () => void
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
    const finish = drag?.finish
    const cancelled = clear()
    finish?.()
    return cancelled
  }
  function clear() {
    if (!drag) return false
    const active = drag
    clearTarget()
    drag = undefined
    const source = frame(active.card?.id)
    const old = source && screenBoxOf(source)
    shield.remove()
    stage.removeAttribute('data-arranging')
    source?.removeAttribute('data-dragging')
    source?.removeAttribute('data-merge-source')
    source?.querySelector('[data-dragged]')?.removeAttribute('data-dragged')
    chip.remove()
    badge.remove()
    guides.remove()
    ghost.remove()
    if (stage.hasPointerCapture(active.id)) stage.releasePointerCapture(active.id)
    if (active.moved) {
      blockClick = true
      preview()
      if (source && old && active.card && !active.tab && !active.edge && !isMotionReduced(window)) {
        const box = stage.getBoundingClientRect()
        flyCardBack(source,{ left:old.left-box.left, top:old.top-box.top })
      }
    }
    return true
  }
  function begin(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element) || drag) return
    blockClick = false
    const target = event.target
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
    if (current().cards.some(item => item.maximized)) return
    interrupt()
    const tab = target.closest<HTMLElement>('[role=tab]')?.dataset.tab
    const edge = target.closest<HTMLElement>('[data-edge]')?.dataset.edge
    drag = { id:event.pointerId,start:point(event),card:pan ? undefined : card,tab,edge,pan,moved:false,geo:owner.geo() }
  }

  function destination(active: Drag, event: PointerEvent) {
    clearTarget()
    active.target = undefined
    active.before = undefined
    const source = active.card
    if (!source || (source.pinned && !active.tab) || active.edge) return
    const headers = document.elementsFromPoint(event.clientX,event.clientY)
    const head = headers.find(node => node.hasAttribute('data-oa-card-head')
      && (active.tab || node.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard !== source.id))
    if (!(head instanceof HTMLElement)) return
    const to = head.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    if (!to) return
    active.target = to
    if (to !== source.id) frame(to)?.setAttribute('data-merge-target','')
    const nodes = [...head.querySelectorAll<HTMLElement>('[data-tab]')].filter(node => node.dataset.tab !== active.tab)
    const target = cardAt(current(),to)
    if (source.id !== to && target) {
      const incoming = source.tabs.filter(tab => !active.tab || tab.id === active.tab)
      const matches = incoming.map(tab => matchingTab(target.tabs,tab,owner.options.tiles)).filter(Boolean)
      for (const match of matches) {
        nodes.find(node => node.dataset.tab === match?.id)?.setAttribute('data-oa-tab-merging','')
      }
      if (matches.length === incoming.length) return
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
      if (!active.tab) chip.append(element('span','mergeChipCount',String(active.card!.tabs.length)))
      stage.append(chip)
    }
    chip.style.transform = 'translate('+(at.x-28)+'px,'+(at.y-18)+'px)'
    if (!active.tab && !source.hasAttribute('data-merge-source')) {
      shrinkIntoChip(chip,screenBoxOf(source))
      source.dataset.mergeSource = ''
    }
  }

  function move(event: PointerEvent) {
    const active = drag
    if (!active || active.id !== event.pointerId) return
    const at = point(event)
    const dx = at.x-active.start.x
    const dy = at.y-active.start.y
    if (!active.moved && Math.hypot(dx,dy) < 4) return
    if (!active.moved) {
      stage.setPointerCapture(event.pointerId)
      if (!active.card && !active.pan && hints++ < 3) toast('按住 ⇧⌘ 拖动来平移画布')
      if (active.pan && current().mode === 'fixed') toast('固定一屏不能平移')
      if (active.card && !active.edge) active.finish = views.startDrag(active.tab ?? active.card.selected)
    }
    active.moved = true
    event.preventDefault()
    const g = active.geo
    const card = active.card
    if (active.pan) {
      const { x,y,zoom } = g.camera
      if (!shield.isConnected) stage.append(shield)
      active.camera = cameraInExtent({ x:x-dx/zoom, y:y-dy/zoom, zoom },g.extent,g.box)
      preview(active.camera)
      overlay.follow(current(),owner.geo())
      return
    }
    const source = frame(card?.id)
    if (!card || !source) return
    stage.dataset.arranging = ''
    source.dataset.dragging = ''
    destination(active,event)
    if (active.tab) {
      const node = [...source.querySelectorAll<HTMLElement>('[data-tab]')].find(n => n.dataset.tab === active.tab)
      if (node) node.dataset.dragged = ''
    }
    if (active.target || active.tab) {
      showChip(active,source,at)
      guides.remove()
      return
    }
    chip.remove()
    source.removeAttribute('data-merge-source')
    const start = card.pinned ?? g.world(card)
    const zoom = card.pinned ? 1 : g.camera.zoom
    const scale = card.pinned?.scale ?? 1
    const min = { w:MIN_SIZE.w*scale,h:MIN_SIZE.h*scale }
    const delta = { x:dx/zoom, y:dy/zoom }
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
    if (edge) {
      badge.textContent = Math.round(result.w/scale)+' × '+Math.round(result.h/scale)
      source.append(badge)
    } else if (!card.pinned) overlay.follow(current(),g,{ id:card.id, rect:result })
  }

  function end(event: PointerEvent) {
    const active = drag
    if (!active || active.id !== event.pointerId) return
    const settling = settle(active,event)
    if (!active.finish) return
    if (settling) {
      settling.onfinish = active.finish
      settling.oncancel = active.finish
    } else active.finish()
  }

  /** @returns The animation that still changes the dropped card's size. */
  function settle(active: Drag, event: PointerEvent): Animation | undefined {
    const { card,tab,target,rect,camera,geo } = active
    if (active.moved && target && chip.isConnected) {
      const head = views.frames.get(target)?.head
      if (head) landChip(chip,landingBox(marker.isConnected ? marker : head,true))
    }
    const moved = active.moved
    active.moved = false
    clear()
    if (!moved) {
      if (!active.pan && !card) commit(focus(current()))
      return
    }
    blockClick = true
    if (camera) { preview(); commit({ ...current(),camera }); return }
    if (!card) return
    const canvas = current()
    const live = cardAt(canvas,card.id)
    if (!live) return
    let settling: Animation | undefined
    if (target) commit(transfer(canvas,card.id,target,tab,active.before,owner.options.tiles))
    else if (tab) {
      const next = detach(canvas,geo,tab,worldPointAt(geo.camera,point(event)))
      commit(next)
      const destination = frame(next.focus)
      if (destination && next !== canvas) settling = openTabCard(destination,{ width:196,height:36 })
    } else if (rect) {
      const fields = live.pinned ? { pinned:{ ...live.pinned,...rect } } : geo.store(rect)
      commit(patchCard(canvas,card.id,fields))
    }
    preview()
    return settling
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
  return { cancel }
}
