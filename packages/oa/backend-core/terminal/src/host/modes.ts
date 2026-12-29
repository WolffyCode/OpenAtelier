import type { Terminal } from '@xterm/headless'

/** DEC state not included by SerializeAddon. Observe complete commands, leaving execution to xterm. */
export class Modes {
  private hidden = false
  private shape = 0
  private mouse = 0
  private margins: [number, number] | undefined
  private readonly terminal: Terminal

  constructor(terminal: Terminal) {
    this.terminal = terminal
    const parser = terminal.parser
    for (const final of ['h', 'l']) {
      parser.registerCsiHandler({ prefix: '?', final }, (params) => {
        for (const code of params) {
          if (code === 25) this.hidden = final === 'l'
          if (code === 1005 || code === 1006 || code === 1015 || code === 1016) this.mouse = final === 'h' ? code : 0
        }
        return false
      })
    }
    parser.registerCsiHandler({ intermediates: ' ', final: 'q' }, ([style]) => {
      if (typeof style === 'number' && style <= 6) this.shape = style
      return false
    })
    parser.registerCsiHandler({ final: 'r' }, ([start, end]) => {
      const top = Number(start) || 1
      const bottom = Math.min(Number(end) || terminal.rows, terminal.rows)
      if (top < bottom) this.margins = [top, bottom]
      return false
    })
    terminal.onResize(() => { this.margins = undefined })
    parser.registerEscHandler({ final: 'c' }, () => {
      this.hidden = false
      this.shape = this.mouse = 0
      this.margins = undefined
      return false
    })
  }

  suffix() {
    let text = this.hidden ? '\x1b[?25l' : '\x1b[?25h'
    if (this.shape) text += `\x1b[${this.shape} q`
    if (this.mouse) text += `\x1b[?${this.mouse}h`
    if (this.margins) {
      const [top, bottom] = this.margins
      const { cursorX, cursorY } = this.terminal.buffer.active
      const row = cursorY + 1 - (this.terminal.modes.originMode ? top - 1 : 0)
      // DECSTBM homes the cursor, so restore its position after the margins.
      text += `\x1b[${top};${bottom}r\x1b[${row};${cursorX + 1}H`
    }
    return text
  }
}
