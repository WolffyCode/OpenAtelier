const stableFrames = 2
const mostFrames = 24

/**
 * Bring a place into view and stay with it until it holds. What was never drawn has only an estimated height,
 * so a place moves as its surroundings are drawn. The user scrolling ends it at once.
 *
 * Whoever scrolls is told by the position alone: any other than the one last set from here is the user's,
 * by a wheel as well as by a find, a link or a screen reader.
 *
 * Adapted from Paseo's agent-stream/prompt-jump-settle.ts.
 */
export function settler(root: HTMLElement, { onUserScroll, onRelease }: { onUserScroll(): void; onRelease(): void }) {
  let frame = 0
  let distance: (() => number | undefined) | undefined
  let press: AbortController | undefined
  let placedTop = 0

  const leftToEnd = () => root.scrollHeight - root.clientHeight - root.scrollTop
  function stop() {
    cancelAnimationFrame(frame)
    distance = undefined
  }
  /** Also called before anything is placed, as a scroll event comes later than the scrolling. */
  function notice() {
    const top = root.scrollTop
    if (!root.clientHeight || top === placedTop) return
    // What became shorter takes the view back with it, exactly to the end.
    const isCut = top < placedTop && leftToEnd() < 1
    placedTop = top
    if (isCut) return
    stop()
    onUserScroll()
  }
  function moveBy(distance: number) {
    root.scrollTop += distance
    // The browser rounds it and keeps it within the ends.
    placedTop = root.scrollTop
  }
  function start(next: () => number | undefined) {
    cancelAnimationFrame(frame)
    distance = next
    let stable = 0
    let frames = 0
    function step() {
      const left = distance?.()
      if (left === undefined) return stop()
      const before = root.scrollTop
      moveBy(Math.abs(left) > 1 ? left : 0)
      // Either end of the conversation can be nearer than the place asked for.
      stable = placedTop === before ? stable + 1 : 0
      if (stable >= stableFrames || ++frames >= mostFrames) return stop()
      frame = requestAnimationFrame(() => {
        notice()
        step()
      })
    }
    step()
  }
  function drop() {
    press?.abort()
    press = undefined
  }
  function release() {
    drop()
    notice()
    onRelease()
  }
  /** What the user presses or selects stays under the pointer. */
  function hold() {
    stop()
    drop()
    press = new AbortController()
    const options = { capture: true, signal: press.signal }
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, release, options)
    // Some releases are never reported, such as those on a scrollbar or a system menu.
    window.addEventListener('pointermove', ({ buttons }) => { if (!buttons) release() }, options)
  }
  root.addEventListener('pointerdown', hold)
  return {
    start, moveBy, notice, leftToEnd,
    dispose() { stop(); drop() },
    get isActive() { return !!distance },
    get isHeld() { return !!press },
  }
}
