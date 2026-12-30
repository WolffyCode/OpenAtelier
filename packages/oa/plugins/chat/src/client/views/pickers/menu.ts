import { button, element } from '../elements.ts'

/** The panel is local to this view. A click outside or Escape restores the toolbar without committing a preview. */
export function menu(label: string, className: string, name: string, onOpen: () => void, onClose?: () => void) {
  const trigger = button(label, className, open)
  const panel = element('div', 'picker ' + name)
  panel.hidden = true
  panel.tabIndex = -1
  trigger.setAttribute('aria-expanded', 'false')
  function close(focus = false) {
    if (panel.hidden) return
    panel.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside, true)
    onClose?.()
    if (focus) trigger.focus()
  }
  function outside(event: Event) {
    const path = event.composedPath()
    if (!path.includes(panel) && !path.includes(trigger)) close()
  }
  function open() {
    if (!panel.hidden) return close(true)
    panel.hidden = false
    trigger.setAttribute('aria-expanded', 'true')
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    const root = trigger.getRootNode()
    const bounds = (root instanceof ShadowRoot ? root.host : document.documentElement).getBoundingClientRect()
    const box = trigger.getBoundingClientRect()
    const above = box.top - bounds.top
    const below = bounds.bottom - box.bottom
    const down = name === 'folders' && below > above
    panel.classList.toggle('below-anchor', down)
    panel.style.maxHeight = Math.max(60, (down ? below : above) - 16) + 'px'
    onOpen()
    if (!panel.matches(':focus-within')) panel.focus({ preventScroll: true })
  }
  panel.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    close(true)
  })
  return { trigger, panel, close }
}
