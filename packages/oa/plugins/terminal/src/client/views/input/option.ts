const endings = new Map(Object.entries({
  ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F',
  F1: 'P', F2: 'Q', F3: 'R', F4: 'S',
}))
const numbers = new Map(Object.entries({
  Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
}))

/** @param event - Option keydown. @returns The iTerm2 sequence, leaving printable symbols and dead keys to macOS. */
export function optionSequence(event: KeyboardEvent) {
  if (event.code === 'Backspace') return event.ctrlKey ? '\x1b[3;7~' : '\x7f'
  if (event.code === 'Enter') return '\r'
  if (event.code === 'Escape') return '\x1b'
  const modifier = 9 + Number(event.shiftKey) + 4 * Number(event.ctrlKey)
  const ending = endings.get(event.code)
  if (ending) return `\x1b[1;${modifier}${ending}`
  const number = numbers.get(event.code)
  if (number) return `\x1b[${number};${modifier}~`
}
