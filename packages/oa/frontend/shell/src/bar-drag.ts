import { element as el, icon } from '@openatelier/frontend-ui-base'
import { BAR_EDGES, type BarEdge, type BarSpot } from './bar-layout.ts'

/** How near to an edge of the window a button counts as over its bar. */
const REACH_PX = { cross: 46, side: 50 }
/** A press that moves less is a click. */
const CLICK_PX = 4
const SHIFT = { duration: 160, easing: 'cubic-bezier(.2, 0, 0, 1)' }
const NAMES: Record<BarEdge, string> = { top: '放到顶栏', left: '放到左栏', right: '放到右栏', bottom: '放到底栏' }

export const isSide = (edge: BarEdge) => edge === 'left' || edge === 'right'

type DragHost = {
  /** What a button looks like on a bar, to show it where it would land. */
  face(id: string, edge: BarEdge): Node[]
  glyph(id: string): string
  /** A button was picked up. */
  lifted(): void
  place(id: string, spot: BarSpot): void
  /** Changes to the bars wait until the button is let go. */
  released(): void
}

function edgeAt(x: number, y: number): BarEdge | undefined {
  if (y < REACH_PX.cross) return 'top'
  if (innerHeight - y < REACH_PX.cross) return 'bottom'
  if (x < REACH_PX.side) return 'left'
  if (innerWidth - x < REACH_PX.side) return 'right'
}

/** The middle of a button where it is laid out, whatever animation still moves it there. */
function middleOf(node: HTMLElement, side: boolean) {
  const bar = (node.offsetParent ?? node).getBoundingClientRect()
  return side ? bar.top + node.offsetTop + node.offsetHeight / 2 : bar.left + node.offsetLeft + node.offsetWidth / 2
}

/** Carry a bar button to another place. The place it would land in opens while the pointer is over it. */
export function barDrag(root: HTMLElement, area: HTMLElement, host: DragHost) {
  let drag: AbortController | undefined
  let isLifted = false

  function start(event: PointerEvent, node: HTMLElement, id: string) {
    if (event.button !== 0 || drag) return
    drag = new AbortController()
    const { signal } = drag
    const lifted = el('div', 'oa-bar-lifted', icon(host.glyph(id)))
    const slot = el('div', 'oa-bar-slot')
    const frames = new Map<BarEdge, HTMLElement>()
    let shifts: Animation[] = []
    let spot: BarSpot | undefined
    const swallow = (click: MouseEvent) => { click.stopImmediatePropagation(); click.preventDefault() }

    function lift() {
      isLifted = true
      host.lifted()
      node.style.opacity = '.25'
      node.addEventListener('click', swallow, { capture: true })
      for (const edge of BAR_EDGES) {
        if (area.querySelector(`[data-bar="${edge}"]`)) continue
        const frame = el('div', 'oa-bar-dropFrame', el('span', '', NAMES[edge]))
        frame.dataset.oaDropFrame = edge
        frames.set(edge, frame)
      }
      root.append(...frames.values(), lifted)
    }
    /** Move the others aside, each from where it is drawn now. */
    function shift(change: () => void) {
      const buttons = [...area.querySelectorAll<HTMLElement>('[data-id]')].filter(button => button !== node)
      const before = buttons.map(button => button.getBoundingClientRect())
      for (const running of shifts) running.cancel()
      change()
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      shifts = buttons.flatMap((button, index) => {
        const was = before[index]!
        const now = button.getBoundingClientRect()
        if (was.left === now.left && was.top === now.top) return []
        return button.animate([{ translate: `${was.left - now.left}px ${was.top - now.top}px` }, { translate: '0px 0px' }], SHIFT)
      })
    }
    function show(next: BarSpot | undefined) {
      const isSame = spot?.edge === next?.edge && spot?.segment === next?.segment && spot?.index === next?.index
      if (isSame) return
      spot = next
      lifted.dataset.over = next?.edge ?? ''
      for (const [edge, frame] of frames) frame.toggleAttribute('data-on', edge === next?.edge)
      shift(() => {
        slot.remove()
        node.style.display = next ? 'none' : ''
        if (!next) return
        slot.replaceChildren(...host.face(id, next.edge))
        slot.dataset.segment = next.segment
        const group = area.querySelector(`[data-bar="${next.edge}"] [data-segment="${next.segment}"]`)
        if (!group) { frames.get(next.edge)?.append(slot); return }
        const others = [...group.querySelectorAll('[data-id]')].filter(button => button !== node)
        group.insertBefore(slot, others[next.index] ?? group.querySelector(':scope > .oa-bar-overflow'))
      })
    }
    function spotAt(x: number, y: number): BarSpot | undefined {
      const edge = edgeAt(x, y)
      if (!edge) return
      const side = isSide(edge)
      const point = side ? y : x
      const segment = point < (side ? innerHeight : innerWidth) / 2 ? 'start' : 'end'
      const others = [...area.querySelectorAll<HTMLElement>(`[data-bar="${edge}"] [data-segment="${segment}"] [data-id]`)]
      const index = others.filter(button => button !== node && point > middleOf(button, side)).length
      return { edge, segment, index }
    }
    function finish(isPlaced: boolean) {
      drag?.abort()
      drag = undefined
      if (!isLifted) return
      isLifted = false
      const target = spot
      for (const running of shifts) running.cancel()
      for (const part of [slot, lifted, ...frames.values()]) part.remove()
      node.style.opacity = node.style.display = ''
      // The release may still be followed by a click on the button.
      setTimeout(() => node.removeEventListener('click', swallow, { capture: true }))
      if (isPlaced && target) host.place(id, target)
      host.released()
    }
    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== event.pointerId) return
      const { clientX: x, clientY: y } = move
      if (!isLifted) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < CLICK_PX) return
        lift()
      }
      lifted.style.left = x + 'px'
      lifted.style.top = y + 'px'
      show(spotAt(x, y))
    }, { signal })
    window.addEventListener('pointerup', (up) => { if (up.pointerId === event.pointerId) finish(true) }, { signal })
    window.addEventListener('keydown', (key) => {
      if (key.key !== 'Escape') return
      key.preventDefault()
      key.stopPropagation()
      finish(false)
    }, { signal, capture: true })
    window.addEventListener('blur', () => finish(false), { signal })
    window.addEventListener('pointercancel', () => finish(false), { signal })
  }
  return { start, isLifted: () => isLifted, dispose: () => drag?.abort() }
}
