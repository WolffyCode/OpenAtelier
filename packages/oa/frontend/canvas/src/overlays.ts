import { element, menu, paletteVar } from '@openatelier/frontend-ui-base'
import { mostUrgent, statusWord, type TabLabel } from '@openatelier/frontend-card'
import { edgeDotsOf, type MarkedCard } from './layout/edge.ts'
import { boundsOf, NO_INSETS, type AreaSize, type WorldRect } from './layout/world.ts'
import type { Geometry } from './model.ts'
import type { CanvasRecord } from './types.ts'
import type { SnapGuide } from './layout/snap.ts'

export function svg<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number> = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [k,v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

function block(rect: WorldRect, cls: string) {
  return svg('rect', { class: cls, x: rect.x, y: rect.y, width: rect.w, height: rect.h })
}

export function overlays(stage: HTMLElement, reveal: (id: string) => void, follows: () => boolean) {
  const dots = element('div', 'edge-layer')
  const map = element('div', 'map-minimap')
  const plan = svg('svg', { class: 'map-map' })
  map.append(plan)
  stage.append(dots)
  let rest = 0
  let fade = 0
  let mapCanvas: string | undefined
  function hideMap() {
    clearTimeout(rest)
    clearTimeout(fade)
    map.remove()
    mapCanvas = undefined
  }
  let popup: (() => void) | undefined
  let last = ''
  function show(canvas: CanvasRecord, geo: Geometry, moved?: { id: string; rect: WorldRect }) {
    if (canvas.mode === 'fixed') return
    clearTimeout(rest)
    clearTimeout(fade)
    mapCanvas = canvas.id
    map.dataset.oaMinimap = 'shown'
    const cards = canvas.cards.filter(card => !card.pinned)
    const rects = cards.map(card => moved?.id === card.id ? moved.rect : geo.world(card))
    const box = boundsOf([...rects,geo.view])!
    const ratio = Math.min(204 / box.w, 124 / box.h)
    const pad = 8 / ratio
    const chip = document.querySelector('[data-oa-zoom]')?.getBoundingClientRect()
    const area = stage.getBoundingClientRect()
    map.style.cssText = 'width:' + (box.w * ratio + 16) + 'px;height:' + (box.h * ratio + 16) + 'px'
    map.style[chip && chip.x < area.x + area.width/2 ? 'left' : 'right'] = '12px'
    map.style[chip && chip.y > area.y + area.height/2 ? 'bottom' : 'top'] = '12px'
    map.style.setProperty('--oa-minimap-radius', String(1.5/ratio) + 'px')
    plan.setAttribute('viewBox', [box.x-pad,box.y-pad,box.w+pad*2,box.h+pad*2].join(' '))
    plan.replaceChildren(...rects.map((rect,index) => {
      const tile = block(rect,'map-card')
      tile.style.fill = paletteVar('sky')
      tile.dataset.oaMinimapCard = cards[index]?.id === canvas.focus ? 'focused' : ''
      tile.setAttribute('vector-effect','non-scaling-stroke')
      return tile
    }))
    const view = block(geo.view,'map-view')
    view.setAttribute('vector-effect','non-scaling-stroke')
    plan.append(view)
    if (!map.isConnected) stage.append(map)
    rest = window.setTimeout(() => {
      map.dataset.oaMinimap = 'fading'
      fade = window.setTimeout(hideMap, 300)
    }, 1000)
  }
  function follow(...moving: Parameters<typeof show>) {
    if (follows()) show(...moving)
  }
  function marks(canvas: CanvasRecord, geo: Geometry, area: AreaSize, labels: Map<string, TabLabel>) {
    if (mapCanvas && mapCanvas !== canvas.id) hideMap()
    const cards: MarkedCard[] = []
    if (!canvas.cards.some(card => card.maximized)) {
      for (const card of canvas.cards) {
        if (card.pinned) continue
        const label = mostUrgent(card.tabs.map(tab => labels.get(tab.id)))
        if (label && !['回了话','等你批准','要你看','出错','失败'].includes(label.status)) continue
        if (!label) continue
        const word = statusWord(label.status)
        cards.push({ id: card.id, rect: geo.world(card),
          mark: { level: label.status === '回了话' ? 'info' : 'action', word: word ? label.title + ' · ' + word : label.title } })
      }
    }
    const groups = edgeDotsOf(cards, geo.camera, area, NO_INSETS)
    const key = JSON.stringify(groups)
    if (last === key) return
    last = key
    dots.replaceChildren(...groups.map((dot) => {
      const button = element('button', 'edge-dot')
      button.style.left = dot.x + 'px'
      button.style.top = dot.y + 'px'
      button.dataset.level = dot.mark.level
      button.title = dot.mark.word
      if (dot.cards.length > 1) {
        button.dataset.count = ''
        button.textContent = String(dot.cards.length)
      }
      button.onclick = (event) => {
        if (dot.cards.length === 1) return reveal(dot.cards[0]!)
        popup?.()
        popup = menu({ x: event.clientX, y: event.clientY, items: dot.cards.map(id => ({
          label: cards.find(card => card.id === id)!.mark.word, run: () => reveal(id),
        })) })
      }
      return button
    }))
  }
  return { show, follow, marks, dispose() {
    hideMap()
    popup?.()
    dots.remove()
  } }
}

export function drawGuides(node: HTMLElement, guides: SnapGuide[], geo: Geometry) {
  const { x, y, zoom } = geo.camera
  node.replaceChildren(...guides.map((guide) => {
    const line = element('span','guide')
    line.dataset.guide = guide.kind
    const left = guide.kind === 'horizontal' ? guide.x1 : guide.x
    const top = guide.kind === 'vertical' ? guide.y1 : guide.y
    line.style.left = (left - x) * zoom + 'px'
    line.style.top = (top - y) * zoom + 'px'
    if (guide.kind === 'vertical') line.style.height = (guide.y2-guide.y1) * zoom + 'px'
    else if (guide.kind === 'horizontal') line.style.width = (guide.x2-guide.x1) * zoom + 'px'
    else {
      line.style[guide.kind === 'gap-across' ? 'width' : 'height'] = 12 * zoom + 'px'
      line.append(element('b','','12'))
    }
    return line
  }))
}
