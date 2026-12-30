import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

/**
 * Draw what React renders at the end of an element that something else owns.
 * @param failed - It threw while it was drawn, at first or later, and nothing of it is left to see. Called once this has returned.
 * @returns Takes it down again.
 */
export function mountReact(root: HTMLElement, content: ReactNode, failed: () => void): () => void {
  let isGone = false
  const place = document.createElement('div')
  place.style.display = 'contents'
  root.append(place)
  const drawn = createRoot(place, {
    onUncaughtError(error) {
      reportError(error)
      queueMicrotask(() => { if (!isGone) failed() })
    },
  })
  flushSync(() => { drawn.render(content) })
  return () => {
    isGone = true
    place.remove()
    // The owner may be a view of React that is being taken down itself, during which another root cannot be.
    queueMicrotask(() => { drawn.unmount() })
  }
}
