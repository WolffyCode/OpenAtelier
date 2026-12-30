import { element, icon, position, positionBy, projectColorOf, projectColorVar } from '@openatelier/frontend-ui-base'

export function button(label: string, press: () => void, glyph?: string, css = '') {
  const node = element('button', css, glyph ? icon(glyph) : label)
  node.setAttribute('aria-label', label)
  node.title = label
  node.onclick = press
  return node
}

export function square(color: string, size = 20) {
  const node = element('span', 'oa-swatch', icon('canvas-default', size === 24 ? 14 : 13))
  node.dataset.oaCanvasSquare = ''
  node.style.setProperty('--oa-square-color', projectColorVar(projectColorOf(color)))
  node.style.setProperty('--side', size + 'px')
  node.style.setProperty('--radius', (size === 20 ? 5 : 6) + 'px')
  return node
}

const PANEL_GAP = 8
/** Under the window's own buttons, for a panel whose button is on no bar. */
const TOP_LEFT = { x: 8, y: 44 }

/** Open a panel from a bar button towards the canvas, or in the corner if the button is not shown. */
export function placeInward(box: HTMLElement, button: HTMLElement) {
  if (!button.isConnected) return position(box, TOP_LEFT.x, TOP_LEFT.y)
  const edge = button.closest<HTMLElement>('[data-bar]')?.dataset.bar
  const at = button.getBoundingClientRect()
  if (edge === 'left') position(box, at.right + PANEL_GAP, at.top)
  else if (edge === 'right') position(box, at.left - PANEL_GAP - box.offsetWidth, at.top)
  else positionBy(box, button)
}

/** One panel per window. Child menus share its outside-click boundary. */
export function panels(root: HTMLElement) {
  let current: { name: string; close(): void; box: HTMLElement } | undefined
  function close() { current?.close() }
  function open(name: string, box: HTMLElement, anchor?: HTMLElement, done?: () => void) {
    close()
    document.dispatchEvent(new Event('oa:menu.dismiss'))
    const lifetime = new AbortController()
    const { signal } = lifetime
    const prior = document.activeElement
    function dismiss() {
      if (signal.aborted) return
      const returnFocus = box.contains(document.activeElement)
      current = undefined
      lifetime.abort()
      box.remove()
      anchor?.setAttribute('aria-expanded', 'false')
      if (returnFocus && prior instanceof HTMLElement) prior.focus({ preventScroll: true })
      done?.()
    }
    current = { name, box, close: dismiss }
    box.classList.add('oa-popup')
    box.dataset.oaModal = name
    box.tabIndex = -1
    box.setAttribute('role', 'dialog')
    root.append(box)
    if (anchor) {
      const rect = anchor.getBoundingClientRect()
      anchor.setAttribute('aria-expanded', 'true')
      position(box, rect.x, rect.bottom + 6)
    }
    document.addEventListener('pointerdown', (event) => {
      const path = event.composedPath()
      if (path.includes(box) || (anchor && path.includes(anchor)) ||
          path.some(item => item instanceof HTMLElement && item.matches('.oa-menu,[data-oa-menu],dialog'))) return
      dismiss()
    }, { signal, capture: true })
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !document.querySelector('dialog[open]')) {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }
    }, { signal })
    box.focus({ preventScroll: true })
    return signal
  }
  return {
    open, close,
    get name() { return current?.name },
    get box() { return current?.box },
  }
}
export type Panels = ReturnType<typeof panels>
