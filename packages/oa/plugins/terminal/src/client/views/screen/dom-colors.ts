import type { Terminal } from '@xterm/xterm'

let installed = false

interface RowFactory {
  _addStyle(element: HTMLElement, declaration: string): void
}

/**
 * xterm 6.0.0, browser/renderer/dom/DomRendererRowFactory.ts:516, writes colors via style attributes.
 * CSP blocks them, then letterSpacing overwrites the attribute on wide cells. Write through CSSOM at source.
 * The same factory class creates every DOM renderer, including replacements after a WebGL loss.
 * @param terminal - The first opened terminal, before WebGL activation.
 */
export function useDomColors(terminal: Terminal) {
  if (installed) return
  type Core = { _renderService: { _renderer: { value: { _rowFactory: RowFactory } } } }
  const factory = (terminal as Terminal & { _core: Core })._core._renderService._renderer.value._rowFactory
  const prototype: RowFactory = Object.getPrototypeOf(factory)
  prototype._addStyle = (element, declaration) => {
    const colon = declaration.indexOf(':')
    element.style.setProperty(declaration.slice(0, colon), declaration.slice(colon + 1))
  }
  installed = true
}
