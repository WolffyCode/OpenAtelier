import { element as el, icon } from '@openatelier/frontend-ui-base'
import { isSide, type BarEdge, type BarSpot } from './bar-layout.ts'

/** How near to an edge of the window a button counts as over its bar. */
const REACH_PX = { cross: 46, side: 50 }
/** In a corner a small change of direction should not flip the target. */
const TIE_PX = 5
/** A press that moves less is a click. */
const CLICK_PX = 4
const SHIFT = { duration: 160, easing: 'cubic-bezier(.2, 0, 0, 1)' }

type DragHost = {
  glyph(id: string): string
  lifted(): void
  preview(id: string, spot?: BarSpot): void
  place(id: string, spot: BarSpot): void
  released(): void
}

function inside(x: number, y: number) {
  return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight
}

function edgeAt(x: number, y: number, previous?: BarEdge): BarEdge | undefined {
  if (!inside(x, y)) return
  const dx = Math.min(x, innerWidth - x)
  const dy = Math.min(y, innerHeight - y)
  const side = x < innerWidth / 2 ? 'left' : 'right'
  const cross = y < innerHeight / 2 ? 'top' : 'bottom'
  if (dx >= REACH_PX.side) return dy < REACH_PX.cross ? cross : undefined
  if (dy >= REACH_PX.cross) return side
  if (Math.abs(dx - dy) <= TIE_PX && (previous === side || previous === cross)) return previous
  return dx < dy ? side : cross
}

/** The middle of a button where it is laid out, whatever animation still moves it there. */
function middleOf(node: HTMLElement, side: boolean) {
  const bar = (node.offsetParent ?? node).getBoundingClientRect()
  return side ? bar.top + node.offsetTop + node.offsetHeight / 2 : bar.left + node.offsetLeft + node.offsetWidth / 2
}

/** Carry a bar button to another place. The place it would land in opens while the pointer is over it. */
export function barDrag(root: HTMLElement, area: HTMLElement, host: DragHost) {
  let drag: { cancel(): void; dispose(): void } | undefined
  let isLifted = false

  function start(event: PointerEvent, node: HTMLElement, id: string) {
    if (event.button !== 0 || drag) return
    const pointer = new AbortController()
    const { signal } = pointer
    const lifted = el('div', 'oa-bar-lifted', icon(host.glyph(id)))
    let spot: BarSpot | undefined
    let cancelled = false
    const shifts: Animation[] = []
    const swallow = (click: MouseEvent) => { click.stopImmediatePropagation(); click.preventDefault() }

    function lift() {
      isLifted = true
      host.lifted()
      node.addEventListener('click', swallow, { capture: true })
      root.append(lifted)
    }
    function stopShifts() {
      for (const shift of shifts) shift.cancel()
      shifts.length = 0
    }
    /** Move the others aside, each from where it is drawn now. */
    function show(next: BarSpot | undefined) {
      const before = new Map<HTMLElement, DOMRect>()
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const button of area.querySelectorAll<HTMLElement>('[data-id]')) {
          if (button !== node) before.set(button, button.getBoundingClientRect())
        }
      }
      stopShifts()
      spot = next
      lifted.dataset.over = next?.edge ?? ''
      host.preview(id, next)
      for (const [button, was] of before) {
        if (!button.isConnected) continue
        const now = button.getBoundingClientRect()
        if (was.left === now.left && was.top === now.top) continue
        const translate = `${was.left - now.left}px ${was.top - now.top}px`
        shifts.push(button.animate([{ translate }, { translate: '0px 0px' }], SHIFT))
      }
    }
    function spotAt(x: number, y: number): BarSpot | undefined {
      const edge = edgeAt(x, y, spot?.edge)
      if (!edge) return
      const side = isSide(edge)
      const point = side ? y : x
      const segment = point < (side ? innerHeight : innerWidth) / 2 ? 'start' : 'end'
      const others = area.querySelectorAll<HTMLElement>(`[data-bar="${edge}"] [data-segment="${segment}"] [data-id]`)
      for (const button of others) {
        if (button.dataset.id !== id && point <= middleOf(button, side)) return { edge, segment, before: button.dataset.id }
      }
      return { edge, segment }
    }
    function endPreview() {
      stopShifts()
      isLifted = false
      lifted.remove()
    }
    function cancel() {
      cancelled = true
      endPreview()
    }
    function dispose() {
      pointer.abort()
      drag = undefined
      endPreview()
      node.removeEventListener('click', swallow, { capture: true })
    }
    drag = { cancel, dispose }
    window.addEventListener('pointermove', (move) => {
      if (cancelled || move.pointerId !== event.pointerId) return
      const { clientX: x, clientY: y } = move
      const first = !isLifted
      if (first) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < CLICK_PX) return
        lift()
      }
      lifted.style.setProperty('--held-x', x + 'px')
      lifted.style.setProperty('--held-y', y + 'px')
      const next = spotAt(x, y)
      if (first || spot?.edge !== next?.edge || spot?.segment !== next?.segment || spot?.before !== next?.before) show(next)
    }, { signal })
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== event.pointerId) return
      pointer.abort()
      drag = undefined
      // Escape and canvas changes end the preview, not the physical press that can still click.
      setTimeout(() => node.removeEventListener('click', swallow, { capture: true }))
      if (!isLifted) return
      endPreview()
      if (spot && inside(up.clientX, up.clientY)) host.place(id, spot)
      host.released()
    }, { signal })
    window.addEventListener('keydown', (key) => {
      if (cancelled || key.key !== 'Escape') return
      key.preventDefault()
      key.stopPropagation()
      cancel()
      host.released()
    }, { signal, capture: true })
    function lost() {
      const redraw = isLifted
      dispose()
      if (redraw) host.released()
    }
    window.addEventListener('blur', lost, { signal })
    window.addEventListener('pointercancel', (e) => { if (e.pointerId === event.pointerId) lost() }, { signal })
  }
  return { start, isLifted: () => isLifted, cancel: () => drag?.cancel(), dispose: () => drag?.dispose() }
}
