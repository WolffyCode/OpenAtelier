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

/** An element of a drawing: its tag, its attributes and what is in it. */
export type DrawnPart = readonly [string, Readonly<Record<string, string>>, readonly DrawnPart[]]

/** @returns The attributes and parts of a drawing at a size. A name that is not known gives a warning sign. */
export function drawing(name: string, size: number): { attributes: Record<string, string>; parts: readonly DrawnPart[] } {
  const [grid, root, parts] = drawings[Object.hasOwn(drawings, name) ? name : 'status/warning']!
  const attributes: Record<string, string> = { viewBox: '0 0 ' + grid + ' ' + grid, width: String(size), height: String(size), ...root }
  // A drawing that names no line width has the same one on the screen at every size.
  const hasOwnLines = !name.startsWith('lucide/') || 'stroke-width' in root
  if (!hasOwnLines) attributes['stroke-width'] = String((size >= 20 ? 1.5 : 1.25) * grid / size)
  return { attributes, parts }
}

/** A string supplied by a component can only select a known drawing. */
export function icon(name: string, size = 16): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const { attributes, parts } = drawing(name, size)
  const node = document.createElementNS(ns, 'svg')
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  node.setAttribute('aria-hidden', 'true')
  node.dataset.oaIcon = name
  function append(parent: SVGElement, children: readonly DrawnPart[]) {
    for (const [tag, given, nested] of children) {
      const part = document.createElementNS(ns, tag)
      for (const [key, value] of Object.entries(given)) part.setAttribute(key, value)
      append(part, nested)
      parent.append(part)
    }
  }
  append(node, parts)
  return node
}

/**
 * Fill an element once the code that draws it has arrived. It is loaded only when it is wanted.
 * @param load - Brings what draws the content and returns how to take it down.
 * @param failed - The code is missing, because it did not arrive, or broken, because it could not draw. Nothing is left in the
 *   element.
 */
export function mountLater(root: HTMLElement, load: () => Promise<(root: HTMLElement) => () => void>,
  failed: (reason: 'missing' | 'broken') => void) {
  let takeDown: (() => void) | undefined
  let isGone = false
  async function fill() {
    let reason: 'missing' | 'broken' = 'missing'
    try {
      const mount = await load()
      reason = 'broken'
      if (!isGone) takeDown = mount(root)
    } catch (error) {
      reportError(error)
      if (!isGone) failed(reason)
    }
  }
  void fill()
  return {
    dispose() {
      isGone = true
      takeDown?.()
    },
  }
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
