import type { ITheme } from '@xterm/xterm'
import { solarizedDark, type TerminalColors } from '@openatelier/contracts-backend'

const ansiNames = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'bright-black', 'bright-red', 'bright-green', 'bright-yellow', 'bright-blue', 'bright-magenta', 'bright-cyan', 'bright-white']

/** @returns The same colors under the names xterm gives them. */
export function xtermTheme(colors: TerminalColors): ITheme {
  const ansi = Object.fromEntries(ansiNames.map((name, index) =>
    [name.replace(/-./, letter => letter[1]!.toUpperCase()), colors.indexed[index]]))
  return {
    ...ansi, foreground: colors.foreground, background: colors.background,
    cursor: colors.cursor, cursorAccent: colors.cursorText,
    selectionBackground: colors.selection, selectionForeground: colors.selectionText,
  }
}

/** Search text stays black even when the matched text carries ANSI colors. */
export const matchColors = { foreground: '#000000', background: '#ffff00', active: solarizedDark.indexed[9]! }
