/** How soon after a click or a command a tab may take the caret out of the field it was in. */
const ACTED_MS = 1000

/** @returns The element with the focus, looked up inside the components' own roots. */
export function focusedElement(): Element | null {
  let element = document.activeElement
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
  return element
}

/** @returns The text field the user is in. */
export function usedField(element = focusedElement()): Element | undefined {
  const isField = element instanceof HTMLElement && (element.isContentEditable || element.matches('textarea,input,[role=textbox]'))
  return isField ? element : undefined
}

/**
 * Hands the caret to the tab the user went to, once its content is there. Content that was not asked for never gets it, and
 * neither does content that arrives after the user has clicked or typed elsewhere.
 */
export function caret(signal: AbortSignal) {
  let wanted: { tab: string; field: Element | undefined } | undefined
  let actedAt = Number.NEGATIVE_INFINITY
  const forget = () => { wanted = undefined }
  const listen = <K extends keyof WindowEventMap>(type: K, run: (event: WindowEventMap[K]) => void) =>
    window.addEventListener(type, run, { capture: true, signal })
  const act = () => { actedAt = performance.now() }
  /** Whoever types stays where they are, however recent the click into the field or the key that opened it. */
  const type = () => {
    forget()
    actedAt = Number.NEGATIVE_INFINITY
  }
  listen('pointerdown', () => { forget(); act() })
  listen('click', act)
  listen('keydown', (event) => {
    if (event.metaKey || event.ctrlKey) act()
    else if (usedField()) type()
  })
  listen('beforeinput', type)
  listen('compositionstart', type)
  return {
    /** The user went to this tab. A plugin may also open one by itself, which must not interrupt typing. */
    ask(tab: string | undefined) {
      const field = usedField()
      const isInterrupting = !!field && performance.now() - actedAt > ACTED_MS
      wanted = tab && !isInterrupting ? { tab, field } : undefined
    },
    /**
     * @param reading - the tab the user looks at now.
     * @param focus - gives its content the caret; undefined while the content is not there yet.
     */
    give(reading: string | undefined, focus: (() => void) | undefined) {
      if (!wanted) return
      if (wanted.tab !== reading) return forget()
      if (!focus) return
      const { field } = wanted
      forget()
      const now = usedField()
      if (!now || now === field) focus()
    },
  }
}
