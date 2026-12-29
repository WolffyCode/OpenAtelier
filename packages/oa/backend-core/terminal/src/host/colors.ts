// Adapted from OpenAtelier 4255987620, packages/oa/component-terminal/src/client/view/terminal-theme.ts (MIT, see NOTICE).
import type { Terminal } from '@xterm/headless'

import type { TerminalPalette } from '@openatelier/contracts-backend'

const special = ['foreground', 'background', 'cursor'] as const
const cube = [0, 95, 135, 175, 215, 255]

function osc(body: string) { return `\x1b]${body}\x1b\\` }
function component(n: number) { return n.toString(16).padStart(2, '0') }

function fallback(palette: TerminalPalette, index: number) {
  if (index < 16) return palette.indexed[index]!
  if (index >= 232) return '#' + component(8 + 10 * (index - 232)).repeat(3)
  const cell = index - 16
  return '#' + [Math.floor(cell / 36), Math.floor(cell / 6) % 6, cell % 6].map(i => component(cube[i]!)).join('')
}

function rgb(hex: string) {
  return 'rgb:' + [1, 3, 5].map(start => hex.slice(start, start + 2).repeat(2)).join('/')
}

export class Colors {
  palette: TerminalPalette
  private readonly indexed = new Map<number, string>()
  private readonly overrides = new Map<number, string>()

  constructor(terminal: Terminal, palette: TerminalPalette, reply: (text: string) => void) {
    this.palette = palette
    const parser = terminal.parser
    parser.registerOscHandler(4, (data) => {
      const parts = data.split(';')
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const index = colorIndex(parts[i]!)
        if (index === undefined) continue
        const value = parts[i + 1]!
        if (value === '?') {
          reply(osc(`4;${index};${rgb(this.indexed.get(index) ?? fallback(this.palette, index))}`))
          continue
        }
        const color = oscColor(value)
        if (color) this.indexed.set(index, color)
      }
      return true
    })
    parser.registerOscHandler(104, (data) => {
      if (!data) this.indexed.clear()
      for (const part of data.split(';')) {
        const index = colorIndex(part)
        if (index !== undefined) this.indexed.delete(index)
      }
      return true
    })
    for (const offset of special.keys()) {
      parser.registerOscHandler(10 + offset, (data) => {
        for (const [i, value] of data.split(';').entries()) {
          const key = special[offset + i]
          if (!key) break
          const code = 10 + offset + i
          if (value === '?') {
            reply(osc(`${code};${rgb(this.overrides.get(code) ?? this.palette[key])}`))
            continue
          }
          const color = oscColor(value)
          if (color) this.overrides.set(code, color)
        }
        return true
      })
      parser.registerOscHandler(110 + offset, () => {
        this.overrides.delete(10 + offset)
        return true
      })
    }
  }

  prefix() {
    let text = ['104;', '110;', '111;', '112;'].map(osc).join('')
    for (const [index, color] of this.indexed) text += osc(`4;${index};${color}`)
    for (const [code, color] of this.overrides) text += osc(`${code};${color}`)
    return text
  }
}

function colorIndex(value: string): number | undefined {
  return /^\d+$/u.test(value) && Number(value) < 256 ? Number(value) : undefined
}

// XParseColor hashes truncate channels; rgb: channels scale. CSS #rgb has different semantics.
function oscColor(value: string): string | undefined {
  const rgb = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/iu.exec(value)
  let channels: string[]
  if (rgb !== null) {
    channels = rgb.slice(1)
    if (!channels.every(channel => channel.length === channels[0]!.length)) return
  } else {
    if (!/^#(?:[\da-f]{3}){1,4}$/iu.test(value)) return
    const width = (value.length - 1) / 3
    channels = [value.slice(1, width + 1), value.slice(width + 1, 2 * width + 1), value.slice(2 * width + 1)]
  }
  return `#${channels.map((channel) => {
    const n = rgb === null
      ? Number.parseInt(channel.padEnd(2, '0').slice(0, 2), 16)
      : Math.round(Number.parseInt(channel, 16) * 255 / (16 ** channel.length - 1))
    return n.toString(16).padStart(2, '0')
  }).join('')}`
}
