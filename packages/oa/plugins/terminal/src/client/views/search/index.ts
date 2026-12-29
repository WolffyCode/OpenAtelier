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
  private frame?: number

  constructor(view: TerminalScreen) {
    this.view = view
    this.matches = new Matches(view.terminal)
    this.input.setAttribute('aria-label', '搜索终端')
    this.input.spellcheck = false
    this.input.oninput = () => this.update(false)
    this.bar = element('div', 'oa-terminal-search', icon('general/search'), this.input, this.count,
      button('上一个', 'general/chevronUp', () => this.move(-1)),
      button('下一个', 'general/chevronDown', () => this.move(1)),
      button('关闭搜索', 'general/close', () => this.close()))
    this.bar.setAttribute('role', 'search')
    this.bar.onkeydown = (event) => {
      if (event.isComposing) return
      if (event.key === 'Escape') this.close()
      else if (event.key === 'Enter' && event.target === this.input) this.move(event.shiftKey ? -1 : 1)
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
        terminal.onScroll(() => this.matches.paint()))
      this.update(false)
    }
    this.input.focus()
    this.input.select()
  }

  private refresh() {
    if (this.frame !== undefined || !this.input.value) return
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined
      this.update(true)
    })
  }

  private update(live: boolean) {
    this.matches.update(this.input.value, live)
    this.count.textContent = this.input.value ? this.matches.label : ''
  }

  private move(direction: number) {
    this.matches.move(direction)
    this.count.textContent = this.matches.label
  }

  private close() {
    this.dispose()
    this.view.terminal.focus()
  }

  dispose() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
    for (const subscription of this.subscriptions) subscription.dispose()
    this.subscriptions.length = 0
    this.matches.dispose()
    this.bar.remove()
    this.removeStyle?.()
    this.removeStyle = undefined
  }
}
