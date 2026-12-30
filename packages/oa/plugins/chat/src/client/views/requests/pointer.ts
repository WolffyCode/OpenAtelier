import { settling } from './layout.ts'

/** A replacement can move under a pointer already aimed at another request. Keep keyboard focus and edits intact. */
export function pointerGuard(list: HTMLElement) {
  const timers = new Map<Element, ReturnType<typeof setTimeout>>()
  let removedAt = -Infinity
  let frame = 0
  const positions = () => new Map([...list.children].map(card => [card, card.getBoundingClientRect()]))

  function release(card: Element) {
    clearTimeout(timers.get(card))
    timers.delete(card)
    card.classList.remove('settling')
  }

  function hold(card: Element) {
    clearTimeout(timers.get(card))
    card.classList.add('settling')
    timers.set(card, setTimeout(() => release(card), settling))
  }

  // Clicking the frame instead of the temporarily unreachable controls must not blur a field.
  list.addEventListener('pointerdown', (event) => {
    if (event.target instanceof Element && timers.has(event.target)) event.preventDefault()
  })

  return {
    before() { return positions() },
    removed(card: Element) {
      removedAt = performance.now()
      release(card)
    },
    changed(before: ReturnType<typeof positions>) {
      cancelAnimationFrame(frame)
      if (!list.childElementCount) return
      if (!before.size && list.childElementCount === 1 && performance.now() - removedAt >= settling) return
      function compare(previous: ReturnType<typeof positions>) {
        const current = positions()
        for (const [card, rect] of current) {
          const old = previous.get(card)
          if (!old || old.top !== rect.top || old.left !== rect.left || old.bottom !== rect.bottom || old.right !== rect.right) {
            hold(card)
          }
        }
        return current
      }
      const now = compare(before)
      // The group may switch between sitting beside the composer and covering it on the next frame.
      frame = requestAnimationFrame(() => compare(now))
    },
    dispose() {
      cancelAnimationFrame(frame)
      for (const card of timers.keys()) release(card)
    },
  }
}
