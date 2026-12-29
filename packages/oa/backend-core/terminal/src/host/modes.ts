import type { Terminal } from '@xterm/headless'

// SerializeAddon omits these values. Read the active buffer, including resets and alternate-screen switches.
interface HeadlessCore {
  coreService: {
    isCursorHidden: boolean
    decPrivateModes: { cursorStyle?: 'block' | 'underline' | 'bar'; cursorBlink?: boolean }
  }
  coreMouseService: { activeEncoding: 'DEFAULT' | 'SGR' | 'SGR_PIXELS' }
  buffer: { scrollTop: number; scrollBottom: number }
}

const styles = { block: 2, underline: 4, bar: 6 }

export function modeSuffix(terminal: Terminal) {
  const { coreService, coreMouseService, buffer }: HeadlessCore = Reflect.get(terminal, '_core')
  let text = coreService.isCursorHidden ? '\x1b[?25l' : '\x1b[?25h'
  const { cursorStyle, cursorBlink } = coreService.decPrivateModes
  if (cursorStyle) text += `\x1b[${styles[cursorStyle] - Number(!!cursorBlink)} q`
  if (coreMouseService.activeEncoding === 'SGR') text += '\x1b[?1006h'
  if (coreMouseService.activeEncoding === 'SGR_PIXELS') text += '\x1b[?1016h'
  const margins = buffer.scrollTop !== 0 || buffer.scrollBottom !== terminal.rows - 1
  if (margins) text += `\x1b[${buffer.scrollTop + 1};${buffer.scrollBottom + 1}r`
  // Both DECSTBM and enabling origin mode home the cursor.
  if (margins || terminal.modes.originMode) {
    const { cursorX, cursorY } = terminal.buffer.active
    const top = terminal.modes.originMode ? buffer.scrollTop : 0
    text += `\x1b[${cursorY + 1 - top};${cursorX + 1}H`
  }
  return text
}
