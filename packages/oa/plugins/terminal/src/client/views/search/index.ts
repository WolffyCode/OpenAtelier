import { element, icon, installStyle } from '@openatelier/frontend-ui-base'
import type { IDisposable } from '@xterm/xterm'
import type { TerminalScreen } from '../screen/index.ts'
import { Matches } from './matches.ts'
import { searchStyle } from './styles.ts'

function button(title: string, drawing: string, action: () => void) {
  const node = element('button', '', icon(drawing))
  node.type = 'button'
  node.setAttribute('aria-label', title)
  node.title = title
  node.onclick = action
  return node
}

/** Search belongs to the surface, not to the host process or tab layout. */
export class TerminalSearch {
  private readonly view: TerminalScreen
  private readonly matches: Matches
  private readonly input = element('input')
  private readonly count = element('output')
  private readonly bar: HTMLElement
  private readonly subscriptions: IDisposable[] = []
  private removeStyle?: () => void
  private refreshTimer?: number
  private scrollFrame?: number
  private restart = false
  private term = ''
  private readonly interacted = (event: Event) => {
    if (!('metaKey' in event && event.metaKey)) this.restart = true
  }

  constructor(view: TerminalScreen) {
    this.view = view
    this.matches = new Matches(view.terminal)
    this.input.setAttribute('aria-label', '搜索终端')
    this.input.spellcheck = false
    this.input.addEventListener('input', (event) => {
      if (!(event instanceof InputEvent && event.isComposing)) this.edit()
    })
    this.input.addEventListener('compositionend', () => this.edit())
    this.bar = element('div', 'oa-terminal-search', icon('general/search'), this.input, this.count,
      button('上一个', 'general/chevronUp', () => this.move(-1)),
      button('下一个', 'general/chevronDown', () => this.move(1)),
      button('关闭搜索', 'general/close', () => this.close()))
    this.bar.setAttribute('role', 'search')
    this.bar.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') this.close()
      else if (event.key === 'Enter' && event.target === this.input) this.move(event.shiftKey ? 1 : -1)
      else return
      event.preventDefault()
      event.stopPropagation()
    }
  }

  open() {
    if (!this.bar.isConnected) {
      const { terminal, element } = this.view
      this.removeStyle = installStyle(searchStyle)
      element.append(this.bar)
      this.subscriptions.push(terminal.onWriteParsed(() => this.refresh()), terminal.onResize(() => this.refresh()),
        terminal.onScroll(() => this.scroll()))
      const gestures = new AbortController()
      for (const type of ['keydown', 'beforeinput', 'paste', 'mousedown']) {
        terminal.element!.addEventListener(type, this.interacted, { capture: true, signal: gestures.signal })
      }
      this.subscriptions.push({ dispose: () => gestures.abort() })
      this.update('start')
    } else if (this.restart) this.update('start')
    this.input.focus()
    this.input.select()
  }

  private edit() {
    const next = this.input.value
    if (next === this.term) return
    const extending = this.term && next.startsWith(this.term)
    this.term = next
    this.update(extending && !this.restart ? 'edit' : 'start')
  }

  private scroll() {
    if (this.scrollFrame !== undefined) return
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = undefined
      this.matches.paint()
    })
  }

  private refresh() {
    if (this.refreshTimer !== undefined || !this.term) return
    // One pending scan includes the most recent write even if output has since stopped.
    this.refreshTimer = window.setTimeout(() => this.update('output'), 200)
  }

  private update(reason: 'start' | 'edit' | 'output') {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    if (reason !== 'output') this.restart = false
    this.matches.update(this.term, reason)
    this.count.textContent = this.term ? this.matches.label : ''
  }

  private move(direction: number) {
    if (!this.term) return
    if (this.restart) {
      this.update('start')
      return
    }
    if (this.refreshTimer !== undefined) this.update('output')
    this.matches.move(direction)
    this.count.textContent = this.matches.label
  }

  private close() {
    // Before the field goes, or the focus would leave the terminal for a moment.
    this.view.terminal.focus()
    this.dispose()
  }

  dispose() {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    if (this.scrollFrame !== undefined) cancelAnimationFrame(this.scrollFrame)
    this.scrollFrame = undefined
    for (const subscription of this.subscriptions) subscription.dispose()
    this.subscriptions.length = 0
    this.matches.dispose()
    this.bar.remove()
    this.removeStyle?.()
    this.removeStyle = undefined
  }
}
