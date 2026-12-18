/**
 * The kept icons come back from the device's storage, which anything on the page could have written. They are parsed
 * as SVG and only drawing is let through: the svg root, shapes, groups and paint servers with their geometry and paint
 * attributes. Scripts, links, foreign content and every other element or attribute are dropped.
 * @module
 */

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

/** The elements an icon may be drawn with. */
const DRAWING_ELEMENTS: ReadonlySet<string> = new Set([
  'svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'clipPath', 'mask',
  'linearGradient', 'radialGradient', 'stop',
])

/** The attributes they may carry. */
const DRAWING_ATTRIBUTES: ReadonlySet<string> = new Set([
  'viewBox', 'width', 'height', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-opacity', 'opacity', 'clip-rule', 'd', 'cx', 'cy', 'r', 'rx', 'ry',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'transform', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits',
  'gradientTransform', 'id', 'clip-path', 'mask', 'aria-hidden',
])

/** A reference to a paint server or clip in the same icon: the only `url()` an attribute may hold. */
const LOCAL_REFERENCE = /^url\(#[\w-]+\)$/

/**
 * @param name - an attribute's name.
 * @param value - its value.
 * @returns whether it draws and points nowhere outside the icon.
 */
function isDrawingAttribute(name: string, value: string): boolean {
  if (!DRAWING_ATTRIBUTES.has(name)) return false
  const isReference = value.trimStart().startsWith('url(')
  return !isReference || LOCAL_REFERENCE.test(value.trim())
}

/** Drop from an element whatever does not draw, through its whole subtree. */
function keepDrawing(element: Element): void {
  for (const attribute of [...element.attributes]) {
    if (!isDrawingAttribute(attribute.name, attribute.value)) element.removeAttribute(attribute.name)
  }
  for (const child of [...element.children]) {
    const isDrawing = child.namespaceURI === SVG_NAMESPACE && DRAWING_ELEMENTS.has(child.localName)
    if (isDrawing) keepDrawing(child)
    else child.remove()
  }
}

/**
 * Parse a kept icon into an element of a document, keeping only what draws.
 * @param markup - the icon's SVG markup.
 * @param target - the document to draw it in.
 * @returns the icon; undefined when the markup is not one svg.
 */
export function importIcon(markup: string, target: Document): SVGSVGElement | undefined {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml')
  const root = parsed.documentElement
  const isSvg = root.namespaceURI === SVG_NAMESPACE && root.localName === 'svg'
  if (!isSvg) return undefined
  keepDrawing(root)
  const imported = target.importNode(root, true)
  return imported instanceof SVGSVGElement ? imported : undefined
}
