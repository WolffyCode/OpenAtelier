import { drawings } from './drawings.ts'

/** Build a DOM node without interpreting product or provider text as markup. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.append(...children)
  return node
}

/** V2 geometry is static. A string supplied by a component can only select a known drawing. */
export function icon(name: string, size = 16): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const [grid, root, parts] = drawings[Object.hasOwn(drawings, name) ? name : 'status/warning']!
  const node = document.createElementNS(ns, 'svg')
  node.setAttribute('viewBox', '0 0 ' + grid + ' ' + grid)
  node.setAttribute('width', String(size))
  node.setAttribute('height', String(size))
  node.setAttribute('aria-hidden', 'true')
  node.dataset.oaIcon = name
  for (const [key, value] of Object.entries(root)) node.setAttribute(key, value)
  if (name === 'lucide/puzzle') node.setAttribute('stroke-width', String((size >= 20 ? 1.5 : 1.25) * grid / size))
  function append(parent: SVGElement, children: typeof parts) {
    for (const [tag, attributes, nested] of children) {
      const part = document.createElementNS(ns, tag)
      for (const [key, value] of Object.entries(attributes)) part.setAttribute(key, value)
      append(part, nested)
      parent.append(part)
    }
  }
  append(node, parts)
  return node
}

const POPUP_GAP = 6
const CHOICE_GAP = 4

/** Fit a popup to the visible window, preserving its requested position where possible. */
export function position(node: HTMLElement, x: number, y: number) {
  const { width, height } = node.getBoundingClientRect()
  node.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + 'px'
  node.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px'
}

/** Open a popup from a button towards the middle of the window: above a button in the lower half, below any other. */
export function positionBy(node: HTMLElement, button: HTMLElement) {
  const at = button.getBoundingClientRect()
  const { width, height } = node.getBoundingClientRect()
  const isLow = at.top > window.innerHeight / 2
  const isRight = at.left > window.innerWidth / 2
  position(node, isRight ? at.right - width : at.left, isLow ? at.top - POPUP_GAP - height : at.bottom + POPUP_GAP)
}

/** Fit a choice menu on one side of its button without covering it. */
export function menuPlacement(anchor: Pick<DOMRect, 'top' | 'bottom'>, height: number, viewport: number) {
  const below = viewport - anchor.bottom - CHOICE_GAP - 8
  const above = anchor.top - CHOICE_GAP - 8
  const isAbove = height > below && above > below
  const maxHeight = Math.max(0, isAbove ? above : below)
  return { y: isAbove ? anchor.top - CHOICE_GAP - Math.min(height, maxHeight) : anchor.bottom + CHOICE_GAP, maxHeight }
}

/** Open a list of choices as wide as its button. A list longer than the room beside the button scrolls. */
export function positionChoices(node: HTMLElement, button: HTMLElement) {
  const at = button.getBoundingClientRect()
  node.style.width = at.width + 'px'
  node.style.minWidth = '0'
  const { y, maxHeight } = menuPlacement(at, node.scrollHeight, window.innerHeight)
  node.style.maxHeight = maxHeight + 'px'
  position(node, at.left, y)
}

/** Each mounting owner removes only its own stylesheet. */
export function installStyle(source: string) {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(source)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(other => other !== sheet) }
}
